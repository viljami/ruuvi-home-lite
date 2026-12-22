import { jetstreamManager } from "@nats-io/jetstream";
import { loadPipelineConfig } from "../config.js";
import { cloudSubject } from "../gateway-message.js";
import { connectNats } from "../nats-connection.js";

// `node cli/cloud-purge.js`: deletes the readings imported from Ruuvi Cloud
// from the stream, and only those. Edgewit still holds them until it is
// rebuilt (cli/reindex.ts). `install.sh --cloud-remove` does both.

async function main(): Promise<void> {
  const { nats } = loadPipelineConfig();
  const connection = await connectNats(nats, "ruuvi-home-cloud-purge");
  try {
    const manager = await jetstreamManager(connection);
    const { purged } = await manager.streams.purge(nats.stream, {
      filter: cloudSubject("*"),
    });
    console.log(`Deleted ${purged} imported readings from ${nats.stream}`);
  } finally {
    await connection.close();
  }
}

main().catch((error) => {
  console.error("Cloud purge failed:", String(error));
  process.exit(1);
});
