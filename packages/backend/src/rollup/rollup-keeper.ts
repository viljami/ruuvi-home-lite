import type { EdgewitStore } from "../edgewit/edgewit-store.js";

// Looks after the Edgewit rollup job. The job runs inside Edgewit and rolls
// up each hour once, `ROLLUP_DELAY_SECONDS` after it ended; this class makes
// sure that only happens to complete hours:
// - The job is created only once ingest has caught up with the stream, so a
//   replay (or a first start on a long backlog) is in Edgewit before the job
//   passes over its hours.
// - A reading stored for an hour the job already rolled up is late: an
//   outage's backlog, or history filled in from Ruuvi Cloud. The job and its
//   index are then deleted and created again, which rolls up everything;
//   meanwhile the views read the readings. Because that is expensive, it
//   waits until ingest has caught up and late readings have stopped for a
//   while, and happens at most every few hours. A marker outside Edgewit
//   remembers it across a restart of the app.
// - A failed run disables the job; it is started again.
// - A job from an earlier version that lacks a metric the views ask for is
//   rebuilt, and so are the summaries after the background update of older
//   readings (backfill/) has given them new values.
// - The summaries expire like the readings: the retention is set on the
//   job's target once Edgewit has created it. A target from Edgewit before
//   2.0.0 has no timestamp field and refuses it, so the rollups are rebuilt.

export const ROLLUP_CHECK_INTERVAL_MS = 30_000;
const LATE_QUIET_MS = 10 * 60_000;
const LATE_REBUILD_INTERVAL_MS = 6 * 60 * 60_000;

// Remembers, outside Edgewit, that late readings still need a rebuild.
export interface RebuildMarker {
  isSet(): Promise<boolean>;
  set(pending: boolean): Promise<void>;
}

export interface RollupKeeperOptions {
  quietMs?: number; // no late reading for this long before a rebuild
  rebuildIntervalMs?: number; // least time between rebuilds for late readings
  marker?: RebuildMarker;
  // True while older readings are still gaining values (backfill/): a job
  // that lacks metrics is then rebuilt only afterwards, once instead of twice.
  hold?: () => boolean;
  now?: () => number; // epoch ms, for tests
}

export interface RollupStatus {
  watermark: string | null; // ISO time: rolled up before this
  lateReadings: number;
  rebuildPending: boolean;
  rebuilds: number;
}

export class RollupKeeper {
  private watermark: number | null = null;
  private rebuildPending = false;
  private markerRead = false;
  private markerSet = false;
  private lastLateAt = -Infinity;
  private lastLateRebuildAt = -Infinity;
  private retentionSet = false;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private lateReadings = 0;
  private rebuilds = 0;
  private requested = false;

  constructor(
    private readonly store: EdgewitStore,
    // True once every message in the stream has been ingested.
    private readonly caughtUp: () => boolean,
    private readonly options: RollupKeeperOptions = {},
  ) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  // Call for each stored reading.
  onStored(timestamp: number): void {
    if (this.watermark !== null && timestamp < this.watermark) {
      this.lateReadings++;
      this.rebuildPending = true;
      this.lastLateAt = this.now();
      this.saveMarker();
    }
  }

  // Asks for a rebuild at the next check, whatever the usual waiting times:
  // the summaries were made from readings that have since gained values.
  requestRebuild(): void {
    this.requested = true;
    this.rebuildPending = true;
    this.lastLateAt = -Infinity;
    this.lastLateRebuildAt = -Infinity;
    this.saveMarker();
  }

  // Writes the marker when it differs from `rebuildPending`. A failure only
  // risks missing a rebuild after a restart, so it is logged.
  private saveMarker(): void {
    const { marker } = this.options;
    if (!marker || this.markerSet === this.rebuildPending) {
      return;
    }
    this.markerSet = this.rebuildPending;
    marker.set(this.rebuildPending).catch((error) => {
      this.markerSet = !this.markerSet;
      console.warn("Could not save the rollup marker:", String(error));
    });
  }

  private async readMarker(): Promise<void> {
    if (this.markerRead) {
      return;
    }
    if (await this.options.marker?.isSet()) {
      this.markerSet = true;
      this.rebuildPending = true;
    }
    this.markerRead = true;
  }

  private lateRebuildDue(): boolean {
    const { quietMs = LATE_QUIET_MS } = this.options;
    const { rebuildIntervalMs = LATE_REBUILD_INTERVAL_MS } = this.options;
    const now = this.now();
    return (
      this.rebuildPending &&
      now - this.lastLateAt >= quietMs &&
      now - this.lastLateRebuildAt >= rebuildIntervalMs
    );
  }

  get status(): RollupStatus {
    return {
      watermark:
        this.watermark === null
          ? null
          : new Date(this.watermark * 1000).toISOString(),
      lateReadings: this.lateReadings,
      rebuildPending: this.rebuildPending,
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
    await this.readMarker();
    this.saveMarker();
    if (!this.caughtUp()) {
      return;
    }
    if (this.lateRebuildDue()) {
      await this.rebuild(
        this.requested
          ? "stored readings gained new values"
          : "readings arrived after their hour was rolled up",
      );
      this.requested = false;
      this.lastLateRebuildAt = this.now();
      return;
    }
    if (!state.exists) {
      console.log("Creating the hourly rollup job");
      await this.store.createRollupJob();
    } else if (!state.current) {
      if (this.options.hold?.()) {
        return;
      }
      return this.rebuild("the job lacks values the views ask for");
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
    // This covers every reading stored so far; one stored from here on may be
    // late again.
    const wasPending = this.rebuildPending;
    this.rebuildPending = false;
    try {
      await this.store.deleteRollups();
    } catch (error) {
      this.rebuildPending ||= wasPending;
      throw error;
    }
    this.watermark = null;
    this.retentionSet = false;
    await this.store.createRollupJob();
    this.saveMarker();
  }
}
