import type { NatsConnection } from "@nats-io/transport-node";
import { jetstreamManager } from "@nats-io/jetstream";
import type { PipelineConfig } from "./config.js";
import type { EdgewitStore } from "./edgewit/edgewit-store.js";

// Prepares a rebuild of Edgewit from the JetStream stream, the source of
// truth: deletes every readings and hourly rollup index, then the ingest
// consumer. The next ingester start creates the consumer again from the
// stream's first message and writes every reading back, and the rollups
// follow; readings older than RETENTION_MONTHS are skipped. Sensor names
// live in NATS and are kept.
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
  const stream = await jsm.streams.info(nats.stream);
  const deletedIndices = await store.deleteAllIndices();
  const deletedConsumer = await jsm.consumers
    .delete(nats.stream, nats.consumer)
    .catch((error: unknown) => {
      if (String(error).includes("consumer not found")) {
        return false;
      }
      throw error;
    });
  return {
    streamMessages: stream.state.messages,
    deletedIndices,
    deletedConsumer,
  };
}
