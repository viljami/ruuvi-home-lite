import type { TimeRange } from "@ruuvi-home/shared";
import type { AggregatedDataRow } from "./sensor-store.js";

// Pushes the newest chart buckets, computed by the store, to clients after
// new readings are stored. At most one round of queries per interval, and
// only for the time ranges someone is viewing.

export interface BucketSource {
  getRecentBuckets(timeRange: TimeRange): Promise<AggregatedDataRow[]>;
}

export interface BucketSink {
  activeTimeRanges(): TimeRange[];
  sendBucketUpdate(timeRange: TimeRange, rows: AggregatedDataRow[]): void;
}

export const BUCKET_PUSH_INTERVAL_MS = 10_000;

export class BucketPublisher {
  private dirty = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly source: BucketSource,
    private readonly sink: BucketSink,
  ) {}

  // Call when readings were stored.
  markDirty(): void {
    this.dirty = true;
  }

  start(intervalMs: number = BUCKET_PUSH_INTERVAL_MS): void {
    this.timer = setInterval(() => void this.publish(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  // Exposed for tests; the timer calls it.
  async publish(): Promise<void> {
    if (!this.dirty) {
      return;
    }
    this.dirty = false;
    for (const range of this.sink.activeTimeRanges()) {
      try {
        this.sink.sendBucketUpdate(
          range,
          await this.source.getRecentBuckets(range),
        );
      } catch (error) {
        this.dirty = true; // try again next interval
        console.error(`Bucket update for ${range} failed:`, String(error));
      }
    }
  }
}
