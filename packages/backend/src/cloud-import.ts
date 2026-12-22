import { loadCloudConfig } from "./config.js";
import { connectNats } from "./nats-connection.js";
import { CloudImporter, type ImportReport } from "./cloud/cloud-importer.js";
import { CloudError, RuuviCloudClient } from "./cloud/ruuvi-cloud-client.js";
import { FileState, MemoryState } from "./cloud/import-state.js";
import {
  CLOUD_INBOX,
  askCoverage,
  publishReadings,
} from "./cloud/stream-port.js";

// The Ruuvi Cloud importer: a service beside the app that fills gaps in the
// stream with the account's cloud history. It is the only holder of the Ruuvi
// login, and its NATS user may publish to `ruuvi.cloud.>` and nothing else.
//
//   node cloud-import.js             run now and then every hour
//   node cloud-import.js --dry-run   once, and publish nothing

const REQUEST_PAUSE_MS = 1000;
const THROTTLED_MINUTES = 6 * 60;
const MINUTE = 60_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function describe(report: ImportReport, dryRun: boolean): string {
  const { sensors, requests, published, unreadable, failed } = report;
  return (
    `Ruuvi Cloud: ${dryRun ? "would import" : "imported"} ${published} readings ` +
    `of ${sensors} sensors with ${requests} requests` +
    (unreadable ? `; ${unreadable} were not readable` : "") +
    (failed.length ? `; skipped ${failed.join(", ")}` : "")
  );
}

// Not logged in: stay up and quiet, or a restart policy would loop.
async function idle(reason: string): Promise<never> {
  console.log(reason);
  for (;;) {
    await sleep(24 * 60 * MINUTE);
  }
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const config = loadCloudConfig();
  if (!config.token) {
    const reason = "Not logged in to Ruuvi Cloud; nothing to import";
    if (dryRun) {
      throw new Error(reason);
    }
    return idle(reason);
  }
  const connection = await connectNats(
    config.nats,
    "ruuvi-home-cloud-import",
    CLOUD_INBOX,
  );
  const importer = new CloudImporter(
    {
      cloud: new RuuviCloudClient(config.token, config.url),
      coverage: (request) => askCoverage(connection, request),
      publish: dryRun
        ? async () => {}
        : (readings) => publishReadings(connection, readings),
      state: dryRun ? new MemoryState() : new FileState(config.statePath),
      pause: () => sleep(REQUEST_PAUSE_MS),
    },
    config,
  );
  if (dryRun) {
    console.log(describe(await importer.run(), true));
    await connection.close();
    return;
  }

  for (;;) {
    let waitMinutes = config.intervalMinutes;
    try {
      console.log(describe(await importer.run(), false));
    } catch (error) {
      const kind = error instanceof CloudError ? error.kind : null;
      if (kind === "unauthorized") {
        await connection.close();
        return idle(
          "Ruuvi Cloud refused the login. Log in again (README, Ruuvi Cloud)",
        );
      }
      if (kind === "throttled") {
        waitMinutes = Math.max(waitMinutes, THROTTLED_MINUTES);
      }
      console.error(
        `Ruuvi Cloud import stopped, next try in ${waitMinutes} minutes:`,
        String(error),
      );
    }
    await sleep(waitMinutes * MINUTE);
  }
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  // Unfinished work is found again as gaps by the next run.
  process.on(signal, () => process.exit(0));
}

main().catch((error) => {
  console.error("Ruuvi Cloud import failed:", String(error));
  process.exit(1);
});
