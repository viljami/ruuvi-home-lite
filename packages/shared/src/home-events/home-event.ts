// Something unusual that a sensor measured: a stretch of time in which the
// anomaly detection scored its values as unlike what that sensor usually
// does. Pure: the scores come from Edgewit, the words from here.

export type EventKind = "climate" | "air";
export type EventStatus = "open" | "resolved";

// One measured value at its furthest from usual during the event, and the same value's
// average over the day before, when that is known.
export interface EventValue {
  name: string; // a field of the readings: temperature, humidity, co2, pm25
  value: number;
  usual: number | null;
  // The lowest and highest it was during the event.
  low?: number;
  high?: number;
}

// With the usual value known, the one to show is the end of the range
// that is further from it: a sauna's heat, not the room it cooled back to.
export function settleValue(value: EventValue): EventValue {
  const { usual, low, high } = value;
  if (usual === null || low === undefined || high === undefined) return value;
  return { ...value, value: high - usual >= usual - low ? high : low };
}

export interface HomeEvent {
  id: string;
  kind: EventKind;
  sensorMac: string;
  start: number; // seconds
  end: number; // seconds, the end of its last unusual interval
  score: number; // the highest anomaly score in it
  values: EventValue[];
  status: EventStatus;
  // What the people of the home say it was.
  label?: string;
  cause?: string;
  note?: string;
  resolvedAt?: number;
  // Resolved by itself: the admin expects such events from this sensor.
  expected?: boolean;
}

// One interval of one sensor, as a detector scored it.
export interface ScoredInterval {
  kind: EventKind;
  sensorMac: string;
  start: number;
  end: number;
  score: number;
  values: { name: string; value: number }[];
}

// Random cut forest scores: about 1 is usual. An event needs one interval
// this far out, and reaches over its neighbours that are at least unusual.
export const EVENT_SCORE = 2.5;
export const EPISODE_SCORE = 2;
// Unusual intervals this close together are one event.
export const EPISODE_GAP_SECONDS = 1800;

export interface Episode {
  kind: EventKind;
  sensorMac: string;
  start: number;
  end: number;
  score: number;
  // Each value at its furthest from the episode's first interval, with the
  // range it moved in.
  values: { name: string; value: number; low: number; high: number }[];
}

const sameSeries = (
  a: { kind: EventKind; sensorMac: string },
  b: { kind: EventKind; sensorMac: string },
): boolean => a.kind === b.kind && a.sensorMac === b.sensorMac;

// Groups scored intervals into episodes, and keeps those that reach
// EVENT_SCORE. Oldest first.
export function episodes(intervals: readonly ScoredInterval[]): Episode[] {
  const sorted = intervals
    .filter((interval) => interval.score >= EPISODE_SCORE)
    .sort((a, b) => a.start - b.start);
  const open: Episode[] = [];
  const all: Episode[] = [];
  // An episode's first interval is still close to usual: each value is
  // kept from the moment it was furthest from there.
  const baseline = new Map<Episode, ScoredInterval["values"]>();
  for (const interval of sorted) {
    const at = open.findIndex((episode) => sameSeries(episode, interval));
    const current = at === -1 ? null : open[at]!;
    if (current && interval.start - current.end <= EPISODE_GAP_SECONDS) {
      current.end = Math.max(current.end, interval.end);
      current.score = Math.max(current.score, interval.score);
      const first = baseline.get(current) ?? [];
      current.values = current.values.map((kept) => {
        const base = first.find((v) => v.name === kept.name)?.value;
        const next = interval.values.find((v) => v.name === kept.name);
        if (base === undefined || !next) return kept;
        const further =
          Math.abs(next.value - base) > Math.abs(kept.value - base);
        return {
          name: kept.name,
          value: further ? next.value : kept.value,
          low: Math.min(kept.low, next.value),
          high: Math.max(kept.high, next.value),
        };
      });
      continue;
    }
    const episode: Episode = {
      ...interval,
      values: interval.values.map((v) => ({
        ...v,
        low: v.value,
        high: v.value,
      })),
    };
    baseline.set(episode, interval.values);
    all.push(episode);
    if (current) open[at] = episode;
    else open.push(episode);
  }
  return all.filter((episode) => episode.score >= EVENT_SCORE);
}

export const eventId = (episode: {
  kind: EventKind;
  sensorMac: string;
  start: number;
}): string =>
  `${episode.kind}-${episode.sensorMac.replace(/:/g, "")}-${episode.start}`;

const overlaps = (event: HomeEvent, episode: Episode): boolean =>
  sameSeries(event, episode) &&
  episode.start <= event.end + EPISODE_GAP_SECONDS &&
  episode.end >= event.start - EPISODE_GAP_SECONDS;

// Adds new episodes to the events and lets known events grow. What people
// wrote about an event is kept, and so is its id. Returns the events,
// oldest first, and those that are new or changed.
export function mergeEpisodes(
  events: readonly HomeEvent[],
  found: readonly Episode[],
): { events: HomeEvent[]; created: HomeEvent[]; changed: HomeEvent[] } {
  const all = events.map((event) => ({ ...event }));
  const created: HomeEvent[] = [];
  const changed = new Set<HomeEvent>();
  for (const episode of found) {
    const known = all.find((event) => overlaps(event, episode));
    if (!known) {
      const event: HomeEvent = {
        id: eventId(episode),
        kind: episode.kind,
        sensorMac: episode.sensorMac,
        start: episode.start,
        end: episode.end,
        score: episode.score,
        values: episode.values.map((value) => ({ ...value, usual: null })),
        status: "open",
      };
      all.push(event);
      created.push(event);
      continue;
    }
    const grew =
      episode.start < known.start ||
      episode.end > known.end ||
      episode.score > known.score;
    if (!grew) continue;
    known.score = Math.max(known.score, episode.score);
    known.values = episode.values.map((value) => {
      const before = known.values.find((v) => v.name === value.name);
      return settleValue({
        ...value,
        low: Math.min(value.low, before?.low ?? value.low),
        high: Math.max(value.high, before?.high ?? value.high),
        usual: before?.usual ?? null,
      });
    });
    known.start = Math.min(known.start, episode.start);
    known.end = Math.max(known.end, episode.end);
    changed.add(known);
  }
  all.sort((a, b) => a.start - b.start);
  return {
    events: all,
    created,
    changed: [...changed].filter((event) => !created.includes(event)),
  };
}

interface ValueWords {
  label: string;
  unit: string;
  decimals: number;
  // A difference of this much is worth a word.
  step: number;
}

export const EVENT_VALUES: Readonly<Record<string, ValueWords>> = {
  temperature: { label: "Temperature", unit: "°C", decimals: 1, step: 1 },
  humidity: { label: "Humidity", unit: "%", decimals: 0, step: 3 },
  co2: { label: "CO₂", unit: "ppm", decimals: 0, step: 100 },
  pm25: { label: "Fine particles", unit: "µg/m³", decimals: 1, step: 3 },
};

const words = (name: string): ValueWords =>
  EVENT_VALUES[name] ?? { label: name, unit: "", decimals: 1, step: 1 };

export function formatEventValue(name: string, value: number): string {
  const { unit, decimals } = words(name);
  return `${value.toFixed(decimals)} ${unit}`.trim();
}

// "Temperature" within a sentence; "CO₂" stays as it is.
const inSentence = (label: string): string =>
  /^[A-Z][a-z]/.test(label) ? label[0]!.toLowerCase() + label.slice(1) : label;

// The value that moved furthest from its usual level, in its own steps.
export function mainValue(event: HomeEvent): EventValue | null {
  const distance = (value: EventValue): number =>
    value.usual === null
      ? 0
      : Math.abs(value.value - value.usual) / words(value.name).step;
  return [...event.values].sort((a, b) => distance(b) - distance(a))[0] ?? null;
}

// "Temperature unusually high", or the people's own name for it.
export function eventTitle(event: HomeEvent): string {
  if (event.label) return event.label;
  const main = mainValue(event);
  if (!main) return "Unusual readings";
  const { label, step } = words(main.name);
  if (main.usual === null || Math.abs(main.value - main.usual) < step) {
    return `Unusual ${inSentence(label)}`;
  }
  return `${label} unusually ${main.value > main.usual ? "high" : "low"}`;
}

// "72.9 °C, usually about 21.4 °C".
export function eventValueWords(value: EventValue): string {
  const now = formatEventValue(value.name, value.value);
  return value.usual === null
    ? now
    : `${now}, usually about ${formatEventValue(value.name, value.usual)}`;
}
