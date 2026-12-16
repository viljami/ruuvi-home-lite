import type { EdgewitStore } from "../edgewit/edgewit-store.js";
import { HOUR, hourSpans, hourStart, staleHours } from "./hourly-queries.js";

// Keeps the hourly rollups in step with the readings. Hours that received
// readings are marked dirty and rolled up again every interval, so the open
// hour stays fresh and a backlog or a replay is rolled up as it arrives.
// At startup, `reconcile` compares readings and rollups hour by hour, which
// catches what a crash left behind.

// The open hour is rolled up again this often (about 56k readings for 20
// tags), so the long views and the sensor list follow within seconds.
export const ROLLUP_INTERVAL_MS = 10_000;

export class HourlyRollup {
  private readonly dirty = new Set<number>();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly store: EdgewitStore,
    private readonly onRolledUp: () => void = () => {},
  ) {}

  // Call for each stored reading.
  markDirty(timestamp: number): void {
    this.dirty.add(hourStart(timestamp));
  }

  get pendingHours(): number {
    return this.dirty.size;
  }

  start(intervalMs: number = ROLLUP_INTERVAL_MS): void {
    this.timer = setInterval(() => void this.run(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  // Rolls up every dirty hour; one run at a time. Hours that fail stay dirty.
  run(): Promise<void> {
    this.running ??= this.rollUpDirty().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async rollUpDirty(): Promise<void> {
    const hours = [...this.dirty];
    this.dirty.clear();
    let written = 0;
    for (const span of hourSpans(hours)) {
      try {
        written += await this.store.rollUp(span.from, span.to);
      } catch (error) {
        for (let hour = span.from; hour < span.to; hour += HOUR) {
          this.dirty.add(hour);
        }
        console.error("Hourly rollup failed, will retry:", String(error));
      }
    }
    if (written > 0) {
      this.onRolledUp();
    }
  }

  // Marks every hour whose rollup does not match its readings, month by
  // month from `from` (epoch seconds) to now, newest month first.
  async reconcile(from: number, nowSeconds: number): Promise<number> {
    let stale = 0;
    for (const [start, end] of monthsBetween(from, nowSeconds).reverse()) {
      const raw = await this.store.hourCounts(start, end, false);
      const rolledUp = await this.store.hourCounts(start, end, true);
      for (const hour of staleHours(raw, rolledUp)) {
        this.dirty.add(hour);
        stale++;
      }
    }
    return stale;
  }
}

// [start, end) of each UTC month from the one holding `from` to the one
// holding `to`.
export function monthsBetween(from: number, to: number): [number, number][] {
  const months: [number, number][] = [];
  const date = new Date(from * 1000);
  let start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
  while (start <= to) {
    const d = new Date(start * 1000);
    const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
    months.push([start, end]);
    start = end;
  }
  return months;
}
