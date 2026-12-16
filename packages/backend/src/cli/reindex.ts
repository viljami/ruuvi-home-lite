import { loadPipelineConfig } from "../config.js";
import { EdgewitClient } from "../edgewit/client.js";
import { EdgewitStore } from "../edgewit/edgewit-store.js";
import { connectNats } from "../nats-connection.js";
import { prepareReindex } from "../reindex.js";

// `npm run reindex`: rebuild Edgewit from the JetStream stream. Stop the
// backend first and start it afterwards (`make reindex` does both).

async function main(): Promise<void> {
  const config = loadPipelineConfig();
  const store = new EdgewitStore(new EdgewitClient(config.edgewit), {
    readingsPrefix: config.edgewit.readingsPrefix,
  });
  const connection = await connectNats(config.nats, "ruuvi-home-reindex");
  try {
    const result = await prepareReindex(connection, config.nats, store);
    const indices = result.deletedIndices.join(", ") || "none";
    console.log(`Deleted Edgewit indices: ${indices}`);
    console.log(
      result.deletedConsumer
        ? `Deleted consumer ${config.nats.consumer}`
        : `Consumer ${config.nats.consumer} did not exist`,
    );
    console.log(
      `Start the backend to replay ${result.streamMessages} messages from stream ${config.nats.stream}.`,
    );
  } finally {
    await connection.close();
  }
}

main().catch((error) => {
  console.error("Reindex failed:", error);
  process.exit(1);
});
