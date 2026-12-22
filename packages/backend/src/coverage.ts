// Which 15-minute slots hold readings, per sensor. The app answers this over
// NATS, and the Ruuvi Cloud importer (cloud/) fills only the other slots.
// Pure functions, no I/O.

export const SLOT_SECONDS = 900;

// NATS request subject. The importer may ask here, and nothing else of the app.
export const COVERAGE_SUBJECT = "app.coverage";
// Sensors per request, so an answer fits in one NATS message (1 MB).
export const MAX_COVERAGE_SENSORS = 10;
export const MAX_COVERAGE_SECONDS = 31 * 86_400;

// [from, to) in epoch seconds, on slot boundaries.
export type SlotRange = [from: number, to: number];

export interface CoverageRequest {
  from: number;
  to: number;
  sensors: string[];
}

export interface CoverageResponse {
  // False while the app still has stream messages to store: what looks like
  // a gap may only be waiting.
  caughtUp: boolean;
  covered: Record<string, SlotRange[]>;
}

export const slotStart = (seconds: number): number =>
  Math.floor(seconds / SLOT_SECONDS) * SLOT_SECONDS;

// Joins ascending slot starts into ranges.
export function slotRanges(starts: number[]): SlotRange[] {
  const ranges: SlotRange[] = [];
  for (const start of starts) {
    const last = ranges.at(-1);
    if (last && last[1] === start) {
      last[1] = start + SLOT_SECONDS;
    } else {
      ranges.push([start, start + SLOT_SECONDS]);
    }
  }
  return ranges;
}

// The parts of [from, to) outside the covered ranges.
export function gaps(
  covered: SlotRange[],
  from: number,
  to: number,
): SlotRange[] {
  const missing: SlotRange[] = [];
  let at = from;
  for (const [start, end] of covered) {
    if (start > at) {
      missing.push([at, Math.min(start, to)]);
    }
    at = Math.max(at, end);
    if (at >= to) {
      return missing;
    }
  }
  if (at < to) {
    missing.push([at, to]);
  }
  return missing;
}

export const inRanges = (ranges: SlotRange[], seconds: number): boolean =>
  ranges.some(([from, to]) => seconds >= from && seconds < to);

const MAC = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;

export function parseCoverageRequest(body: unknown): CoverageRequest | null {
  const { from, to, sensors } = (body ?? {}) as Partial<CoverageRequest>;
  const valid =
    Number.isInteger(from) &&
    Number.isInteger(to) &&
    from! >= 0 &&
    to! > from! &&
    to! - from! <= MAX_COVERAGE_SECONDS &&
    Array.isArray(sensors) &&
    sensors.length > 0 &&
    sensors.length <= MAX_COVERAGE_SENSORS &&
    sensors.every((mac) => typeof mac === "string" && MAC.test(mac));
  return valid ? { from: from!, to: to!, sensors: sensors! } : null;
}
