import type { ExtendedSensorReading } from "@ruuvi-home/shared";
import type { BulkAction, BulkItemResult } from "../edgewit/bulk.js";
import { planBatch, type IncomingMessage } from "../ingest/batch-plan.js";
import { PreferExtended } from "../ingest/prefer-extended.js";

// Brings readings stored by an earlier version up to date, in the
// background and without deleting anything.
//
// A new version may keep more of each reading (signal strength, dew point,
// the air quality score...). New readings get those values as they arrive;
// the ones already in Edgewit do not have them. Instead of emptying Edgewit
// and filling it again, which would leave the dashboard without history for
// as long as that takes, this reads the stream (the source of truth) from
// its start up to where it ended when the update began, and writes each
// reading again under the id it already has. The dashboard, live ingest and
// a Ruuvi Cloud import carry on meanwhile; history only gains values.
//
// It is slow on purpose (a pause after every batch) and resumable: how far
// it got is saved outside Edgewit, so a restart continues where it stopped.

export const BACKFILL_BATCH = 500;
const PAUSE_MS = 200;
const RETRY_MS = 5000;
const SAVE_EVERY_BATCHES = 20;
// The stream may have dropped its oldest messages; this many empty reads in
// a row mean there is nothing more to read before the target.
const EMPTY_READS_BEFORE_DONE = 5;

export interface StreamMessage extends IncomingMessage {
  sequence: number;
}

// Reads the stream in order. Empty when nothing arrived in time.
export interface BackfillSource {
  lastSequence(): Promise<number>;
  read(fromSequence: number, max: number): Promise<StreamMessage[]>;
}

export interface BackfillState {
  // The readings schema version that all of Edgewit has.
  version: number;
  // While a backfill runs: the stream sequence it runs to, and how far it got.
  target?: number;
  done?: number;
}

export interface BackfillStateStore {
  read(): Promise<BackfillState | null>;
  write(state: BackfillState): Promise<void>;
}

export interface BackfillWriter {
  writeReadings(
    readings: ExtendedSensorReading[],
    action: BulkAction,
  ): Promise<BulkItemResult[]>;
}

export interface BackfillOptions {
  version: number; // the schema version this app writes
  // Seconds: readings before it are past retention and skipped.
  oldestKept: () => number;
  // False while live ingest has a backlog; the backfill then waits its turn.
  idle?: () => boolean;
  onDone?: () => void;
  batchSize?: number;
  pauseMs?: number;
  retryMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface BackfillStatus {
  state: "not-needed" | "running" | "done";
  done: number;
  target: number;
  percent: number;
  updated: number; // readings written again
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms).unref());

export class Backfiller {
  private running = false;
  private finished: Promise<void> = Promise.resolve();
  private readonly formats = new PreferExtended();
  readonly status: BackfillStatus = {
    state: "not-needed",
    done: 0,
    target: 0,
    percent: 100,
    updated: 0,
  };

  constructor(
    private readonly source: BackfillSource,
    private readonly writer: BackfillWriter,
    private readonly states: BackfillStateStore,
    private readonly options: BackfillOptions,
  ) {}

  // `fresh`: Edgewit was empty when the app started, so everything in it is
  // written by this version. Returns whether a backfill started.
  async start(fresh: boolean): Promise<boolean> {
    const { version } = this.options;
    const saved = fresh ? null : await this.states.read();
    // No record and readings in Edgewit: they are from before versions.
    const state: BackfillState = fresh
      ? { version }
      : (saved ?? { version: 1 });
    if (state.version >= version) {
      if (!saved || saved.version !== state.version || saved.target) {
        await this.states.write({ version: state.version });
      }
      return false;
    }
    const target = state.target ?? (await this.source.lastSequence());
    const done = Math.min(state.done ?? 0, target);
    await this.states.write({ version: state.version, target, done });
    Object.assign(this.status, { state: "running", target, done });
    this.setPercent();
    console.log(
      `Updating stored readings to version ${version} in the background: ` +
        `${target - done} stream messages to go. The dashboard keeps working.`,
    );
    this.running = true;
    this.finished = this.run(state.version).catch((error) =>
      console.error("Backfill stopped:", String(error)),
    );
    return true;
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.finished;
  }

  private setPercent(): void {
    const { done, target } = this.status;
    this.status.percent =
      target === 0 ? 100 : Math.floor((done / target) * 100);
  }

  private get sleep(): (ms: number) => Promise<void> {
    return this.options.sleep ?? defaultSleep;
  }

  private async run(fromVersion: number): Promise<void> {
    const { batchSize = BACKFILL_BATCH, pauseMs = PAUSE_MS } = this.options;
    const { retryMs = RETRY_MS, idle = () => true } = this.options;
    const { target } = this.status;
    let batches = 0;
    let emptyReads = 0;
    while (this.running && this.status.done < target) {
      if (!idle()) {
        await this.sleep(retryMs);
        continue;
      }
      let messages: StreamMessage[];
      try {
        messages = (
          await this.source.read(this.status.done + 1, batchSize)
        ).filter((message) => message.sequence <= target);
        if (messages.length === 0) {
          if (++emptyReads >= EMPTY_READS_BEFORE_DONE) {
            break;
          }
          await this.sleep(pauseMs);
          continue;
        }
        emptyReads = 0;
        if (!(await this.write(messages))) {
          await this.sleep(retryMs);
          continue;
        }
      } catch (error) {
        console.warn("Backfill will retry:", String(error));
        await this.sleep(retryMs);
        continue;
      }
      this.status.done = messages.at(-1)!.sequence;
      this.setPercent();
      if (++batches % SAVE_EVERY_BATCHES === 0) {
        await this.save({
          version: fromVersion,
          target,
          done: this.status.done,
        });
      }
      await this.sleep(pauseMs);
    }
    if (!this.running) {
      await this.save({ version: fromVersion, target, done: this.status.done });
      return;
    }
    await this.states.write({ version: this.options.version });
    Object.assign(this.status, { state: "done", done: target, percent: 100 });
    console.log(
      `Stored readings are up to date (${this.status.updated} written again)`,
    );
    this.options.onDone?.();
  }

  // Progress is a convenience: failing to save it only repeats some work.
  private async save(state: BackfillState): Promise<void> {
    await this.states
      .write(state)
      .catch((error) =>
        console.warn("Could not save backfill progress:", String(error)),
      );
  }

  // False when Edgewit asked to try again later. A reading Edgewit rejects
  // was rejected when it first arrived too, and is passed over.
  private async write(messages: StreamMessage[]): Promise<boolean> {
    const plan = planBatch(messages, this.options.oldestKept(), this.formats);
    if (plan.writes.length === 0) {
      return true;
    }
    const results = await this.writer.writeReadings(
      plan.writes.map((write) => write.reading),
      "index",
    );
    if (results.some((result) => result.outcome === "retry")) {
      return false;
    }
    this.status.updated += results.filter(
      (result) => result.outcome === "stored",
    ).length;
    return true;
  }
}
