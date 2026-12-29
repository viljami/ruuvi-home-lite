import {
  episodes,
  mergeEpisodes,
  settleValue,
  type EventKind,
  type HomeEvent,
} from "@ruuvi-home/shared";
import { DETECTORS, LOOK_BACK_DAYS, type DetectorClient } from "./detectors.js";
import {
  RESULTS_PATH,
  parseResults,
  parseUsual,
  resultsQuery,
  usualQuery,
} from "./results.js";

// Turns the detectors' scores into the home's events: looks at the newest
// results every few minutes, adds what is new to the list of events, and
// tells when the list changed. The events are kept in NATS (they hold what
// people write about them); Edgewit gets a copy to search.

export const ANOMALY_INTERVAL_MS = 120_000;
// How far back each look reaches: results come up to an interval late, and
// an event that is still going on has to be found again to grow.
const LOOK_SECONDS = 48 * 3600;
const FIRST_LOOK_RETRY_MS = 10_000;
const FULL_LOOKS = 4;
// A long past takes a new detector longer than those first looks, so now
// and then a look reaches all the way back again.
const FULL_LOOK_EVERY_SECONDS = 3600;
// The list never grows beyond this; the oldest go first.
export const MAX_EVENTS = 500;

// Edgewit's copy of the events, beside the readings.
export const EVENTS_INDEX = "ruuvi-events";

export const EVENTS_MAPPING = {
  mappings: {
    properties: {
      kind: { type: "keyword" },
      sensorMac: { type: "keyword" },
      status: { type: "keyword" },
      cause: { type: "keyword" },
      start: { type: "date", format: "epoch_second" },
      end: { type: "date", format: "epoch_second" },
      resolvedAt: { type: "date", format: "epoch_second" },
      score: { type: "float" },
    },
  },
};

export interface EventStore {
  read(): Promise<HomeEvent[]>;
  write(events: HomeEvent[]): Promise<void>;
}

export interface Detectors {
  ensure(): Promise<Partial<Record<EventKind, string>>>;
}

export interface AnomalyOptions {
  readingsIndex: string;
  eventsIndex: string;
  // False while the app is catching up or rewriting stored readings: the
  // detectors would learn from a moving past.
  idle: () => boolean;
  onChange: (events: HomeEvent[], created: HomeEvent[]) => void;
  // A last word on an event that was just found, such as resolving one the
  // home expects.
  prepare?: (event: HomeEvent) => Promise<HomeEvent>;
  now?: () => number; // seconds
}

export class AnomalyService {
  private events: HomeEvent[] | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  // Looks that still reach all the way back: a new detector's look at the
  // past takes a while to arrive.
  private fullLooks = FULL_LOOKS;
  private lastFullLook = 0;
  private detectorIds = "";
  private indexReady = false;
  // The change to the list that is being stored, if any.
  private storing: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly client: DetectorClient,
    private readonly detectors: Detectors,
    private readonly store: EventStore,
    private readonly options: AnomalyOptions,
  ) {}

  start(intervalMs: number = ANOMALY_INTERVAL_MS): void {
    this.timer = setInterval(() => void this.refresh(), intervalMs);
    this.timer.unref();
    void this.firstLook();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // The first looks wait for the app to catch up and for new detectors'
  // look at the past, not for the interval.
  private async firstLook(): Promise<void> {
    await this.refresh();
    if (this.fullLooks === 0 || !this.timer) return;
    setTimeout(() => void this.firstLook(), FIRST_LOOK_RETRY_MS).unref();
  }

  async current(): Promise<HomeEvent[]> {
    this.events ??= await this.store.read();
    return this.events;
  }

  // Changes what people say about an event. Null when there is no such
  // event.
  async update(
    id: string,
    change: (event: HomeEvent) => HomeEvent,
  ): Promise<HomeEvent | null> {
    const updated = await this.inTurn(async () => {
      const events = [...(await this.current())];
      const index = events.findIndex((event) => event.id === id);
      if (index === -1) return null;
      events[index] = change({ ...events[index]! });
      await this.save(events, []);
      return events[index]!;
    });
    if (updated) await this.copy([updated]);
    return updated;
  }

  // One change to the list at a time, each made to the newest list: one
  // made to an older copy would undo what was stored meanwhile.
  private inTurn<T>(change: () => Promise<T>): Promise<T> {
    const turn = this.storing.then(change);
    this.storing = turn.catch(() => {});
    return turn;
  }

  // One at a time. A failure is tried again at the next interval.
  refresh(): Promise<void> {
    this.running ??= this.look()
      .catch((error) => {
        console.warn("Anomaly check failed:", String(error));
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private now(): number {
    return this.options.now?.() ?? Math.floor(Date.now() / 1000);
  }

  private async look(): Promise<void> {
    if (!this.options.idle()) return;
    const ids = await this.detectors.ensure();
    const kindOf: Record<string, EventKind> = {};
    for (const [kind, id] of Object.entries(ids)) {
      kindOf[id] = kind as EventKind;
    }
    if (Object.keys(kindOf).length === 0) return;
    const idKey = Object.keys(kindOf).sort().join();
    if (idKey !== this.detectorIds) {
      this.detectorIds = idKey;
      this.fullLooks = FULL_LOOKS;
    }
    // The first looks, and one an hour, reach as far as a new detector
    // looked back.
    const now = this.now();
    const full =
      this.fullLooks > 0 || now - this.lastFullLook >= FULL_LOOK_EVERY_SECONDS;
    if (full) this.lastFullLook = now;
    const reach = full ? LOOK_BACK_DAYS * 86_400 : LOOK_SECONDS;
    const response = await this.client.expect(
      "POST",
      RESULTS_PATH,
      resultsQuery(Object.keys(kindOf), now - reach),
      [404],
    );
    this.fullLooks = Math.max(0, this.fullLooks - 1);
    const found = episodes(parseResults(response.body, kindOf));
    const before = await this.current();
    const { events, created, changed } = mergeEpisodes(before, found);
    // A full list has no room for what is older than all of it.
    const kept = events.slice(-MAX_EVENTS);
    const fresh = created.filter((event) => kept.includes(event));
    if (fresh.length + changed.length === 0) return;
    for (const event of fresh) {
      await this.addUsual(event);
      if (this.options.prepare) {
        Object.assign(event, await this.options.prepare(event));
      }
    }
    // People may have changed events since `before` was read: the episodes
    // are merged again, into what they left.
    const prepared = new Map(fresh.map((event) => [event.id, event]));
    const touched = await this.inTurn(async () => {
      const latest = mergeEpisodes(await this.current(), found);
      await this.save(
        latest.events
          .slice(-MAX_EVENTS)
          .map((event) => prepared.get(event.id) ?? event),
        fresh,
      );
      return [...fresh, ...latest.changed];
    });
    await this.copy(touched);
  }

  // What the values were on the day before the event.
  private async addUsual(event: HomeEvent): Promise<void> {
    const fields =
      DETECTORS.find((spec) => spec.kind === event.kind)?.features ?? [];
    try {
      const response = await this.client.expect(
        "POST",
        `/${this.options.readingsIndex}/_search`,
        usualQuery(event.sensorMac, fields, event.start),
      );
      const usual = parseUsual(response.body);
      event.values = event.values.map((value) =>
        settleValue({
          ...value,
          usual:
            usual[value.name] === undefined
              ? null
              : Math.round(usual[value.name]! * 100) / 100,
        }),
      );
    } catch (error) {
      console.warn("Could not read what was usual:", String(error));
    }
  }

  // Within `inTurn` only, so that listeners hear the lists in order.
  private async save(events: HomeEvent[], created: HomeEvent[]): Promise<void> {
    await this.store.write(events);
    this.events = events;
    this.options.onChange(events, created);
  }

  // Edgewit's copy is for searching; failing to write it loses nothing.
  private async copy(touched: HomeEvent[]): Promise<void> {
    const index = `/${this.options.eventsIndex}`;
    try {
      if (!this.indexReady) {
        // 400: it is there already.
        await this.client.expect("PUT", index, EVENTS_MAPPING, [400]);
        this.indexReady = true;
      }
      for (const event of touched) {
        await this.client.send("PUT", `${index}/_doc/${event.id}`, event);
      }
    } catch (error) {
      console.warn("Could not copy events to Edgewit:", String(error));
    }
  }
}
