import {
  SERVER_USER,
  VIEWER_USER,
  removeAnalysis,
  setUpAnalysis,
} from "../analysis/analysis-users.js";
import { loadPipelineConfig } from "../config.js";
import { EdgewitClient } from "../edgewit/client.js";

// `node cli/analysis-users.js [remove]`: creates (or removes) Edgewit's
// users for OpenSearch Dashboards on a PC or Mac, and prints their new
// passwords once. `install.sh --analysis` runs it.

async function main(): Promise<void> {
  const { edgewit } = loadPipelineConfig();
  const client = new EdgewitClient(edgewit);
  if (process.argv[2] === "remove") {
    await removeAnalysis(client);
    console.log("Removed the users for OpenSearch Dashboards.");
    return;
  }
  const patterns = new Set([
    "ruuvi-*",
    `${edgewit.readingsIndex}*`,
    `${edgewit.hourlyIndex}*`,
  ]);
  const passwords = await setUpAnalysis(client, [...patterns]);
  console.log(`DASHBOARDS_SERVER_PASSWORD=${passwords.server}`);
  console.log(`Sign in to Dashboards as: ${VIEWER_USER}`);
  console.log(`Password:                 ${passwords.viewer}`);
  console.log(`(Dashboards itself signs in to Edgewit as ${SERVER_USER}.)`);
}

main().catch((error) => {
  console.error("Could not change the analysis users:", String(error));
  process.exit(1);
});
