import { EventEmitter } from "events";
import { connect, nanos, type NatsConnection } from "@nats-io/transport-node";
import {
  AckPolicy,
  DiscardPolicy,
  StorageType,
  StoreCompression,
  jetstream,
  jetstreamManager,
  type JsMsg,
  type StreamConfig,
} from "@nats-io/jetstream";
import type { ExtendedSensorReading } from "@ruuvi-home/shared";
import type { PipelineConfig } from "../config.js";
import type { EdgewitStore } from "../edgewit/edgewit-store.js";
import {
  decisionFor,
  planBatch,
  type Decision,
  type IncomingMessage,
} from "./batch-plan.js";
import { Sampler } from "./sampler.js";

// Reads Ruuvi Gateway messages from a JetStream stream (fed by the NATS
// server's MQTT listener) and writes them to Edgewit. A message is acked only
// after Edgewit has stored the reading, so nothing acknowledged is lost.
//
// Events: "stored" (ExtendedSensorReading) for each newly stored reading.

const FETCH_WAIT_MS = 1000;
const RETRY_DELAY_MS = 5000;
const ACK_WAIT_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface IngestStats {
  stored: number;
  duplicates: number;
  sampledOut: number;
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
  private connection: NatsConnection | null = null;
  private running = false;
  private indicesMissing = false;
  private readonly sampler: Sampler;
  readonly stats: IngestStats = {
    stored: 0,
    duplicates: 0,
    sampledOut: 0,
    terminated: 0,
    retried: 0,
    lastStoredAt: null,
    consumerPending: null,
  };

  constructor(
    private readonly config: PipelineConfig,
    private readonly store: EdgewitStore,
  ) {
    super();
    this.sampler = new Sampler(config.ingest.sampleSeconds);
  }

  async start(): Promise<void> {
    const { nats } = this.config;
    this.connection = await connect({
      servers: nats.servers,
      name: "ruuvi-home-ingester",
      maxReconnectAttempts: -1,
      ...(nats.user ? { user: nats.user } : {}),
      ...(nats.pass ? { pass: nats.pass } : {}),
    });
    await this.ensureStreamAndConsumer();
    this.running = true;
    void this.loop();
    console.log(
      `Ingesting ${nats.subjects.join(",")} from stream ${nats.stream}`,
    );
  }

  private async ensureStreamAndConsumer(): Promise<void> {
    const { nats } = this.config;
    const jsm = await jetstreamManager(this.connection!);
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
      ack_policy: AckPolicy.Explicit,
      ack_wait: nanos(ACK_WAIT_MS),
      max_ack_pending: this.config.ingest.batchSize * 4,
    });
  }

  private async loop(): Promise<void> {
    const { nats, ingest } = this.config;
    const consumer = await jetstream(this.connection!).consumers.get(
      nats.stream,
      nats.consumer,
    );
    while (this.running) {
      try {
        if (this.indicesMissing) {
          await this.store.ensureIndices();
          this.indicesMissing = false;
        }
        const batch = await consumer.fetch({
          max_messages: ingest.batchSize,
          expires: FETCH_WAIT_MS,
        });
        const messages: JsMsg[] = [];
        for await (const message of batch) {
          messages.push(message);
        }
        if (messages.length > 0) {
          await this.handle(messages);
        }
        this.stats.consumerPending = (await consumer.info(true)).num_pending;
      } catch (error) {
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
    const plan = planBatch(incoming, this.sampler);

    for (const { message, decision, reason } of plan.decided) {
      if (decision === "term") {
        console.warn(
          `Dropping message on ${incoming[message]!.subject}: ${reason}`,
        );
      } else {
        this.stats.sampledOut++;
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
      if (
        result.outcome === "retry" &&
        result.reason?.includes("index_not_found")
      ) {
        this.indicesMissing = true;
      }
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
      message.nak(RETRY_DELAY_MS);
    } else {
      this.stats.terminated++;
      message.term();
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.connection) {
      await this.connection.drain();
      this.connection = null;
    }
  }
}
