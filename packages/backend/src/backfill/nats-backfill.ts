import type { NatsConnection } from "@nats-io/transport-node";
import {
  DeliverPolicy,
  jetstream,
  jetstreamManager,
  type Consumer,
} from "@nats-io/jetstream";
import { Kvm } from "@nats-io/kv";
import { STATE_BUCKET } from "../rollup/rebuild-marker.js";
import type {
  BackfillSource,
  BackfillState,
  BackfillStateStore,
  StreamMessage,
} from "./backfiller.js";

// The backfill's two ends in NATS: the readings stream, read with a
// consumer of its own that NATS forgets when it goes quiet (the ingest
// consumer is not touched), and a key in the app's state bucket.

const KEY = "readings-schema";
const FETCH_WAIT_MS = 2000;

export async function openBackfillState(
  connection: NatsConnection,
  bucket: string = STATE_BUCKET,
): Promise<BackfillStateStore> {
  const kv = await new Kvm(jetstream(connection)).create(bucket);
  return {
    read: async () => {
      const text = (await kv.get(KEY))?.string();
      return text ? (JSON.parse(text) as BackfillState) : null;
    },
    write: async (state) => {
      await kv.put(KEY, JSON.stringify(state));
    },
  };
}

export class StreamReader implements BackfillSource {
  private consumer: Consumer | null = null;
  private next = -1;

  constructor(
    private readonly connection: NatsConnection,
    private readonly stream: string,
  ) {}

  async lastSequence(): Promise<number> {
    const jsm = await jetstreamManager(this.connection);
    return (await jsm.streams.info(this.stream)).state.last_seq;
  }

  async read(fromSequence: number, max: number): Promise<StreamMessage[]> {
    try {
      if (!this.consumer || this.next !== fromSequence) {
        this.consumer = await jetstream(this.connection).consumers.get(
          this.stream,
          {
            deliver_policy: DeliverPolicy.StartSequence,
            opt_start_seq: fromSequence,
          },
        );
      }
      const batch = await this.consumer.fetch({
        max_messages: max,
        expires: FETCH_WAIT_MS,
      });
      const messages: StreamMessage[] = [];
      for await (const message of batch) {
        messages.push({
          sequence: message.seq,
          subject: message.subject,
          data: message.data,
          storedAtSeconds: Math.floor(
            Number(message.info.timestampNanos) / 1e9,
          ),
        });
      }
      this.next = (messages.at(-1)?.sequence ?? fromSequence - 1) + 1;
      return messages;
    } catch (error) {
      this.consumer = null;
      throw error;
    }
  }
}
