import { EventEmitter } from "events";
import { nanos, type NatsConnection } from "@nats-io/transport-node";
import {
  AckPolicy,
  DeliverPolicy,
  DiscardPolicy,
  StorageType,
  StoreCompression,
  jetstream,
  jetstreamManager,
  type Consumer,
  type JsMsg,
  type StreamConfig,
} from "@nats-io/jetstream";
import type { ExtendedSensorReading } from "@ruuvi-home/shared";
import type { PipelineConfig } from "../config.js";
import type { EdgewitStore } from "../edgewit/edgewit-store.js";
import { retentionStart } from "../edgewit/readings-index.js";
import {
  decisionFor,
  planBatch,
  type Decision,
  type IncomingMessage,
} from "./batch-plan.js";
import { PreferExtended } from "./prefer-extended.js";

// Reads Ruuvi Gateway messages from a JetStream stream (fed by the NATS
// server's MQTT listener) and writes every reading to Edgewit. A message is
// acked only after Edgewit has stored the reading, so nothing acknowledged is
// lost. The stream is the source of truth: a new consumer starts from its
// first message, which is how Edgewit is rebuilt (cli/reindex.ts).
//
// Events: "stored" (ExtendedSensorReading) for each newly stored reading.

const FETCH_WAIT_MS = 1000;
const RETRY_DELAY_MS = 5000;
const ACK_WAIT_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

// A pull gives up with "heartbeats missed" when NATS is silent for two idle
// heartbeats (half of FETCH_WAIT_MS each), which a brief stall on a Pi can
// cause. The consumer is fine: it is an empty or short pull, not a failure.
export function isHeartbeatsMissed(error: unknown): boolean {
  return String(error).includes("heartbeats missed");
}

export interface IngestStats {
  stored: number;
  duplicates: number;
  skipped: number; // gateway status messages and readings past retention
  terminated: number;
  retried: number;
  lastStoredAt: number | null; // epoch ms
  consumerPending: number | null;
}

export function streamConfig(
  config: PipelineConfig["nats"],
): Partial<StreamConfig> & { name: string } {
  return {
    name: config.stream,
    subjects: config.subjects,
    storage: StorageType.File,
    compression: StoreCompression.S2,
    max_age: nanos(config.maxAgeDays * DAY_MS), // 0 keeps forever
    max_bytes: config.maxBytes,
    discard: DiscardPolicy.Old, // a full stream drops its oldest messages
  };
}

export class NatsIngester extends EventEmitter {
  private running = false;
  private lastRetryAt = -Infinity;
  private readonly formats = new PreferExtended();
  private stopped: Promise<void> = Promise.resolve();
  readonly stats: IngestStats = {
    stored: 0,
    duplicates: 0,
    skipped: 0,
    terminated: 0,
    retried: 0,
    lastStoredAt: null,
    consumerPending: null,
  };

  constructor(
    private readonly connection: NatsConnection,
    private readonly config: PipelineConfig,
    private readonly store: EdgewitStore,
  ) {
    super();
  }

  async start(): Promise<void> {
    const { nats } = this.config;
    await this.ensureStreamAndConsumer();
    this.running = true;
    this.stopped = this.loop();
    console.log(
      `Ingesting ${nats.subjects.join(",")} from stream ${nats.stream}`,
    );
  }

  // True once every message in the stream has been handled, and none is
  // waiting to be tried again.
  caughtUp(): boolean {
    return (
      this.stats.consumerPending === 0 &&
      Date.now() - this.lastRetryAt > 3 * RETRY_DELAY_MS
    );
  }

  private async ensureStreamAndConsumer(): Promise<void> {
    const { nats } = this.config;
    const jsm = await jetstreamManager(this.connection);
    const wanted = streamConfig(nats);
    try {
      await jsm.streams.info(nats.stream);
      await jsm.streams.update(nats.stream, wanted);
    } catch (error) {
      if (!String(error).includes("stream not found")) {
        throw error;
      }
      await jsm.streams.add(wanted);
    }
    await jsm.consumers.add(nats.stream, {
      durable_name: nats.consumer,
      deliver_policy: DeliverPolicy.All,
      ack_policy: AckPolicy.Explicit,
      ack_wait: nanos(ACK_WAIT_MS),
      max_ack_pending: this.config.ingest.batchSize * 4,
    });
  }

  private async loop(): Promise<void> {
    const { nats, ingest } = this.config;
    let consumer: Consumer | null = null;
    let failed = false;
    while (this.running) {
      try {
        if (!consumer) {
          if (failed) {
            // The stream or the consumer may have been deleted.
            await this.ensureStreamAndConsumer();
          }
          consumer = await jetstream(this.connection).consumers.get(
            nats.stream,
            nats.consumer,
          );
        }
        const batch = await consumer.fetch({
          max_messages: ingest.batchSize,
          expires: FETCH_WAIT_MS,
        });
        const messages: JsMsg[] = [];
        try {
          for await (const message of batch) {
            messages.push(message);
          }
        } catch (error) {
          if (!isHeartbeatsMissed(error)) {
            throw error;
          }
          // Handle what arrived, then pull again with the same consumer.
        }
        if (messages.length > 0) {
          await this.handle(messages);
        }
        this.stats.consumerPending = (await consumer.info()).num_pending;
      } catch (error) {
        consumer = null;
        failed = true;
        if (this.running) {
          console.error("Ingest loop error, retrying:", String(error));
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        }
      }
    }
  }

  private async handle(messages: JsMsg[]): Promise<void> {
    const incoming: IncomingMessage[] = messages.map((m) => ({
      subject: m.subject,
      data: m.data,
      storedAtSeconds: Math.floor(Number(m.info.timestampNanos) / 1e9),
    }));
    const oldestKept = retentionStart(
      Math.floor(Date.now() / 1000),
      this.config.edgewit.retentionDays,
    );
    const plan = planBatch(incoming, oldestKept, this.formats);

    for (const { message, decision, reason } of plan.decided) {
      if (decision === "term") {
        console.warn(
          `Dropping message on ${incoming[message]!.subject}: ${reason}`,
        );
      } else {
        this.stats.skipped++;
      }
      this.apply(messages[message]!, decision);
    }

    let results;
    try {
      results = await this.store.writeReadings(
        plan.writes.map((w) => w.reading),
      );
    } catch (error) {
      console.error("Edgewit write failed, will retry:", String(error));
      plan.writes.forEach((w) => this.apply(messages[w.message]!, "nak"));
      return;
    }

    results.forEach((result, i) => {
      const { message, reading } = plan.writes[i]!;
      const decision = decisionFor(result);
      this.count(result.outcome, reading);
      if (decision === "term") {
        console.warn(`Edgewit rejected ${reading.sensorMac}: ${result.reason}`);
      }
      this.apply(messages[message]!, decision);
    });
  }

  private count(outcome: string, reading: ExtendedSensorReading): void {
    if (outcome === "stored") {
      this.stats.stored++;
      this.stats.lastStoredAt = Date.now();
      this.emit("stored", reading);
    } else if (outcome === "duplicate") {
      this.stats.duplicates++;
    } else if (outcome === "retry") {
      this.stats.retried++;
    }
  }

  private apply(message: JsMsg, decision: Decision): void {
    if (decision === "ack") {
      message.ack();
    } else if (decision === "nak") {
      this.lastRetryAt = Date.now();
      message.nak(RETRY_DELAY_MS);
    } else {
      this.stats.terminated++;
      message.term();
    }
  }

  // Finishes the batch in hand; the connection belongs to the caller.
  async stop(): Promise<void> {
    this.running = false;
    await this.stopped;
  }
}
