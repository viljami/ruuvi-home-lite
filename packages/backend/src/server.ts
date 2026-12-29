import { applyMute, type ExtendedSensorReading } from "@ruuvi-home/shared";
import type { NatsConnection } from "@nats-io/transport-node";
import { WebServer } from "./web-server.js";
import { SensorService } from "./sensor-service.js";
import { registerAirMessages } from "./air-messages.js";
import { registerAlertMessages } from "./alerts/alert-messages.js";
import { AlertService } from "./alerts/alert-service.js";
import { createMailer } from "./alerts/mailer.js";
import { AnomalyService, EVENTS_INDEX } from "./anomaly/anomaly-service.js";
import { DetectorKeeper } from "./anomaly/detectors.js";
import {
  MuteKeeper,
  eventsMessage,
  registerEventMessages,
} from "./anomaly/event-messages.js";
import { openAnomalyState } from "./anomaly/nats-events.js";
import { registerSensorMessages } from "./sensor-messages.js";
import {
  dashboardUrl,
  loadMailConfig,
  loadPipelineConfig,
  loadWebConfig,
  type MailConfig,
  type PipelineConfig,
} from "./config.js";
import { EdgewitClient } from "./edgewit/client.js";
import { EdgewitStore } from "./edgewit/edgewit-store.js";
import { NatsIngester } from "./ingest/nats-ingester.js";
import { serveCoverage } from "./coverage-service.js";
import { connectNats } from "./nats-connection.js";
import { SensorColors } from "./sensor-colors.js";
import { openSensorNames } from "./sensor-names.js";
import { BucketPublisher } from "./bucket-publisher.js";
import { RollupKeeper } from "./rollup/rollup-keeper.js";
import { openRebuildMarker } from "./rollup/rebuild-marker.js";
import { prepareReindex, rebuildReason } from "./reindex.js";
import { Backfiller } from "./backfill/backfiller.js";
import { HealthService, sensorHealthMessage } from "./health/health-service.js";
import { registerHeatingMessages } from "./heating/heating-messages.js";
import { StreamReader, openBackfillState } from "./backfill/nats-backfill.js";
import {
  READINGS_SCHEMA_VERSION,
  retentionStart,
} from "./edgewit/readings-index.js";

// Ruuvi Gateway --MQTT--> NATS (JetStream stream) --> ingester --> Edgewit
// (every reading, expired by retention, and an hourly rollup job) -->
// dashboard. Sensor names live in a NATS key-value bucket.

// Live pushes are for readings from the last few minutes; a replayed backlog
// is shown by the next history query instead.
const LIVE_PUSH_MAX_AGE_SECONDS = 5 * 60;
const STARTUP_RETRY_MS = 5000;

class RuuviServer {
  private connection: NatsConnection | null = null;
  private ingester: NatsIngester | null = null;
  private webServer: WebServer | null = null;
  private backfill: Backfiller | null = null;
  private isShuttingDown: boolean = false;

  constructor() {
    this.setupProcessHandlers();
  }

  async init(): Promise<void> {
    try {
      console.log("Starting Ruuvi Home Lite server...");
      await this.start(loadPipelineConfig());
      console.log("Server initialization complete");
    } catch (error) {
      console.error("❌ Server initialization failed:", error);
      process.exit(1);
    }
  }

  private async start(config: PipelineConfig): Promise<void> {
    const store = new EdgewitStore(
      new EdgewitClient(config.edgewit),
      config.edgewit,
    );
    console.log(`Using Edgewit at ${config.edgewit.url}`);
    let emptyEdgewit = false;
    await this.retryUntilReady("Edgewit", async () => {
      emptyEdgewit = await store.ensureIndices();
    });

    let connection: NatsConnection | null = null;
    await this.retryUntilReady("NATS", async () => {
      connection = await connectNats(config.nats, "ruuvi-home-backend");
    });
    this.connection = connection!;

    const reason = rebuildReason(emptyEdgewit, await store.legacyIndices());
    if (reason) {
      console.log(`${reason}; rebuilding Edgewit from the stream`);
      await prepareReindex(this.connection, config.nats, store);
      await store.ensureIndices();
    }

    const names = await openSensorNames(this.connection, config.nats.namesBucket);

    const sensorService = new SensorService(names);
    const webServer = new WebServer(store, sensorService, loadWebConfig());
    this.webServer = webServer;
    const { broadcastNames } = registerSensorMessages(webServer, sensorService);
    const colors = new SensorColors(names, broadcastNames);
    // Before new readings come in: the sensors already stored, in one go.
    try {
      const known = await store.getLatestSensorReadings();
      await colors.ensure(known.map((reading) => reading.sensorMac));
    } catch (error) {
      console.warn("Sensors get their colours as they are heard:", String(error));
    }
    const buckets = new BucketPublisher(store, webServer);
    buckets.start();
    const ingester = new NatsIngester(this.connection, config, store);
    const backfill = new Backfiller(
      new StreamReader(this.connection, config.nats.stream),
      store,
      await openBackfillState(this.connection),
      {
        version: READINGS_SCHEMA_VERSION,
        oldestKept: () =>
          retentionStart(
            Math.floor(Date.now() / 1000),
            config.edgewit.retentionDays,
          ),
        idle: () => ingester.caughtUp(),
        onDone: () => rollups.requestRebuild(),
      },
    );
    this.backfill = backfill;
    const rollups = new RollupKeeper(store, () => ingester.caughtUp(), {
      marker: await openRebuildMarker(this.connection),
      hold: () => backfill.status.state === "running",
    });
    // Learns how far the rollups reach before anything is stored, so late
    // readings in the backlog are noticed.
    await rollups.check();
    rollups.start();
    ingester.on("stored", (reading: ExtendedSensorReading) => {
      void colors.ensure([reading.sensorMac]);
      buckets.markDirty();
      rollups.onStored(reading.timestamp);
      const age = Math.floor(Date.now() / 1000) - reading.timestamp;
      if (age <= LIVE_PUSH_MAX_AGE_SECONDS) {
        webServer.broadcastToClients(reading);
      }
    });
    await this.retryUntilReady("JetStream", () => ingester.start());
    this.ingester = ingester;
    serveCoverage(this.connection, store, () => ingester.caughtUp());
    // Everything in an Edgewit that was empty is written by this version.
    await backfill.start(emptyEdgewit || reason !== null);

    const anomalyState = await openAnomalyState(this.connection);
    const mail = this.mailConfig();
    const alerts = new AlertService(anomalyState.alerts, {
      mailer: mail ? createMailer(mail) : null,
      dashboardUrl: dashboardUrl(),
      names: async () =>
        new Map(
          (await sensorService.getSensorNames())
            .filter((name) => name.customName)
            .map((name) => [name.sensorMac, name.customName]),
        ),
    });
    const isAdmin = (token: string): boolean =>
      sensorService.isValidAdminToken(token);
    registerAlertMessages(webServer, alerts, isAdmin);

    const health = new HealthService(store, (report) => {
      webServer.broadcast(sensorHealthMessage(report, backfill.status));
      void alerts.onHealth(report);
    });
    webServer.addHandler("getSensorHealth", async (_request, reply) => {
      const report = await health.current();
      if (report) reply(sensorHealthMessage(report, backfill.status));
    });
    health.start();
    registerAirMessages(webServer, store);
    registerHeatingMessages(
      webServer,
      store,
      async () =>
        new Map(
          (await sensorService.getSensorNames()).map((name) => [
            name.sensorMac.toLowerCase(),
            name.tags ?? [],
          ]),
        ),
    );

    const mutes = new MuteKeeper(anomalyState.mutes);
    const edgewitClient = new EdgewitClient(config.edgewit);
    const anomalies = new AnomalyService(
      edgewitClient,
      new DetectorKeeper(
        edgewitClient,
        anomalyState.detectors,
        config.edgewit.readingsIndex,
      ),
      anomalyState.events,
      {
        readingsIndex: config.edgewit.readingsIndex,
        eventsIndex: EVENTS_INDEX,
        idle: () => ingester.caughtUp() && backfill.status.state !== "running",
        onChange: (events) => {
          void eventsMessage(events, mutes).then((message) =>
            webServer.broadcast(message),
          );
          void alerts.onEvents(events);
        },
        prepare: async (event) =>
          applyMute(event, await mutes.current(), Math.floor(Date.now() / 1000)),
      },
    );
    registerEventMessages(webServer, anomalies, mutes, isAdmin);
    anomalies.start();

    webServer.setHealthCheck(async () => {
      const edgewit = await store.isHealthy();
      const nats = !this.connection!.isClosed();
      return {
        healthy: edgewit && nats,
        edgewit,
        nats,
        ingest: ingester.stats,
        rollups: rollups.status,
        backfill: backfill.status,
      };
    });
  }

  // A wrong mail setting turns alert mail off, not the app.
  private mailConfig(): MailConfig | null {
    try {
      return loadMailConfig();
    } catch (error) {
      console.warn(`Alert mail is off: ${String(error)}`);
      return null;
    }
  }

  private async retryUntilReady(
    name: string,
    attempt: () => Promise<void>,
  ): Promise<void> {
    for (;;) {
      try {
        await attempt();
        return;
      } catch (error) {
        console.warn(`${name} not ready (${String(error)}), retrying...`);
        await new Promise((resolve) => setTimeout(resolve, STARTUP_RETRY_MS));
      }
    }
  }

  private setupProcessHandlers(): void {
    // Graceful shutdown on SIGTERM
    process.on("SIGTERM", () => {
      console.log("Received SIGTERM, shutting down gracefully...");
      this.shutdown();
    });

    // Graceful shutdown on SIGINT (Ctrl+C)
    process.on("SIGINT", () => {
      console.log("Received SIGINT, shutting down gracefully...");
      this.shutdown();
    });

    // Handle uncaught exceptions
    process.on("uncaughtException", (error) => {
      console.error("💥 Uncaught Exception:", error);
      this.shutdown(1);
    });

    // Handle unhandled promise rejections
    process.on("unhandledRejection", (reason, promise) => {
      console.error("💥 Unhandled Rejection at:", promise, "reason:", reason);
      this.shutdown(1);
    });
  }

  private shutdown(exitCode: number = 0): void {
    if (this.isShuttingDown) {
      return;
    }

    this.isShuttingDown = true;
    console.log("🔄 Shutting down server...");

    try {
      this.webServer?.close();
    } catch (error) {
      console.error("Error closing web server:", error);
    }

    // Finish the batch in hand, then close NATS; unacked messages are
    // redelivered on the next start.
    setTimeout(() => process.exit(exitCode), 10_000).unref();
    void Promise.all([this.ingester?.stop(), this.backfill?.stop()])
      .then(() => this.connection?.drain())
      .catch((error) => console.error("Error closing NATS:", error))
      .finally(() => {
        console.log("Server shutdown complete");
        process.exit(exitCode);
      });
  }
}

// Initialize server
async function startServer(): Promise<void> {
  try {
    const server = new RuuviServer();
    await server.init();
  } catch (error) {
    console.error("💥 Failed to start Ruuvi server:", error);
    process.exit(1);
  }
}

startServer();
