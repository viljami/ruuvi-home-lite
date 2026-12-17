import type { EdgewitStore } from "../edgewit/edgewit-store.js";

// Looks after the Edgewit rollup job. The job runs inside Edgewit and rolls
// up each hour once, `ROLLUP_DELAY_SECONDS` after it ended; this class makes
// sure that only happens to complete hours:
// - The job is created only once ingest has caught up with the stream, so a
//   replay (or a first start on a long backlog) is in Edgewit before the job
//   passes over its hours.
// - A reading stored for an hour the job already rolled up is late. Once
//   ingest has caught up, the job and its index are deleted and created
//   again, which rolls up everything; meanwhile the views read the readings.
// - A failed run disables the job; it is started again.
// - A job from an earlier version that lacks a field the views ask for
//   (the Ruuvi Air values) is rebuilt.
// - The summaries expire like the readings: the retention is set on the
//   job's target once Edgewit has created it. A target from Edgewit before
//   2.0.0 has no timestamp field and refuses it, so the rollups are rebuilt.

export const ROLLUP_CHECK_INTERVAL_MS = 30_000;

export interface RollupStatus {
  watermark: string | null; // ISO time: rolled up before this
  lateReadings: number;
  rebuilds: number;
}

export class RollupKeeper {
  private watermark: number | null = null;
  private rebuildPending = false;
  private retentionSet = false;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private lateReadings = 0;
  private rebuilds = 0;

  constructor(
    private readonly store: EdgewitStore,
    // True once every message in the stream has been ingested.
    private readonly caughtUp: () => boolean,
  ) {}

  // Call for each stored reading.
  onStored(timestamp: number): void {
    if (this.watermark !== null && timestamp < this.watermark) {
      this.lateReadings++;
      this.rebuildPending = true;
    }
  }

  get status(): RollupStatus {
    return {
      watermark:
        this.watermark === null
          ? null
          : new Date(this.watermark * 1000).toISOString(),
      lateReadings: this.lateReadings,
      rebuilds: this.rebuilds,
    };
  }

  start(intervalMs: number = ROLLUP_CHECK_INTERVAL_MS): void {
    this.timer = setInterval(() => void this.check(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  // One check at a time; errors are logged and the next check tries again.
  check(): Promise<void> {
    this.running ??= this.checkOnce()
      .catch((error) => console.error("Rollup check failed:", String(error)))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async checkOnce(): Promise<void> {
    const state = await this.store.rollupState();
    this.watermark = state.watermark;
    if (!this.caughtUp()) {
      return;
    }
    if (this.rebuildPending) {
      this.rebuildPending = false;
      return this.rebuild(
        `${this.lateReadings} readings arrived after their hour was rolled up`,
      );
    }
    if (!state.exists) {
      console.log("Creating the hourly rollup job");
      await this.store.createRollupJob();
    } else if (!state.current) {
      return this.rebuild("the job lacks the Ruuvi Air values");
    } else if (state.status === "failed") {
      console.warn(`Rollup job failed (${state.failureReason}); restarting it`);
      await this.store.restartRollupJob();
    } else if (!this.retentionSet) {
      const result = await this.store.applyRollupRetention();
      this.retentionSet = result === "applied";
      if (result === "refused") {
        return this.rebuild("the rollup index cannot take a retention");
      }
    }
  }

  // Deletes the job and its index and creates the job again, which rolls up
  // everything; meanwhile the views read the readings.
  private async rebuild(reason: string): Promise<void> {
    this.rebuilds++;
    console.log(`Rebuilding the hourly rollups: ${reason}`);
    await this.store.deleteRollups();
    this.watermark = null;
    this.retentionSet = false;
    await this.store.createRollupJob();
  }
}
