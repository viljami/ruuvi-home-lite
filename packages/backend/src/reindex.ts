import type { NatsConnection } from "@nats-io/transport-node";
import { jetstreamManager } from "@nats-io/jetstream";
import type { PipelineConfig } from "./config.js";
import type { EdgewitStore } from "./edgewit/edgewit-store.js";

// Prepares a rebuild of Edgewit from the JetStream stream, the source of
// truth: deletes the rollup job, the readings and rollup indices (and the
// monthly indices of earlier versions), then the ingest consumer. The next
// ingester start creates the consumer again from the stream's first message
// and writes every reading back; readings older than RETENTION_DAYS are
// skipped. Once it has caught up, the rollup job is created again and rolls
// up everything. Sensor names live in NATS and are kept.
//
// The ingester must be stopped: a running one would recreate the consumer
// half-way through.

export interface ReindexResult {
  streamMessages: number;
  deletedIndices: string[];
  deletedConsumer: boolean;
}

export async function prepareReindex(
  connection: NatsConnection,
  nats: PipelineConfig["nats"],
  store: EdgewitStore,
): Promise<ReindexResult> {
  const jsm = await jetstreamManager(connection);
  // A first start has neither the stream nor the consumer yet: the
  // ingester creates them.
  const orWhenMissing =
    <T>(fallback: T) =>
    (error: unknown): T => {
      if (/(stream|consumer) not found/.test(String(error))) {
        return fallback;
      }
      throw error;
    };
  const streamMessages = await jsm.streams
    .info(nats.stream)
    .then((stream) => stream.state.messages)
    .catch(orWhenMissing(0));
  const deletedIndices = await store.deleteAllIndices();
  const deletedConsumer = await jsm.consumers
    .delete(nats.stream, nats.consumer)
    .catch(orWhenMissing(false));
  return {
    streamMessages,
    deletedIndices,
    deletedConsumer,
  };
}

// Why Edgewit must be rebuilt from the stream when the app starts, or null.
// An Edgewit without the readings index is empty (a first start, or a new
// data volume such as the move to Edgewit 3.x): the ingest consumer may
// already have acknowledged the whole stream, so it is deleted and replays
// from the first message. On a first start there is no consumer yet and the
// rebuild costs nothing.
export function rebuildReason(
  emptyEdgewit: boolean,
  legacyIndices: string[],
): string | null {
  if (legacyIndices.length > 0) {
    return `Found monthly indices of an earlier version (${legacyIndices.join(", ")})`;
  }
  if (emptyEdgewit) {
    return "Edgewit has no readings index";
  }
  return null;
}
