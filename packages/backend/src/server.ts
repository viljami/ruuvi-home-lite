import type { ExtendedSensorReading } from "@ruuvi-home/shared";
import { Database } from "./db.js";
import { MQTTClient, SensorDataEvent } from "./mqtt-client.js";
import { WebServer } from "./web-server.js";
import { SensorService } from "./sensor-service.js";
import type { SensorStore } from "./sensor-store.js";
import { loadPipelineConfig, type PipelineConfig } from "./config.js";
import { findInvalidField } from "./reading-validator.js";
import { EdgewitClient } from "./edgewit/client.js";
import { EdgewitStore } from "./edgewit/edgewit-store.js";
import { NatsIngester } from "./ingest/nats-ingester.js";
import { runRetention, scheduleRetention } from "./retention-job.js";
import { BucketPublisher } from "./bucket-publisher.js";

// Live pushes are for readings from the last few minutes; a replayed backlog
// is shown by the next history query instead.
const LIVE_PUSH_MAX_AGE_SECONDS = 5 * 60;
const STARTUP_RETRY_MS = 5000;

class RuuviServer {
  private database!: SensorStore;
  private mqttClient: MQTTClient | null = null;
  private ingester: NatsIngester | null = null;
  private webServer!: WebServer;
  private sensorService!: SensorService;
  private isShuttingDown: boolean = false;

  constructor() {
    // Constructor now only sets up process handlers
    this.setupProcessHandlers();
  }

  async init(): Promise<void> {
    try {
      console.log("Starting Ruuvi Home Lite server...");

      const config = loadPipelineConfig();
      if (config.storage === "edgewit") {
        await this.initEdgewit(config);
      } else {
        await this.initSqlite();
      }

      console.log("Server initialization complete");
    } catch (error) {
      console.error("❌ Server initialization failed:", error);
      process.exit(1);
    }
  }

  // NATS JetStream -> Edgewit pipeline (STORAGE=edgewit).
  private async initEdgewit(config: PipelineConfig): Promise<void> {
    const store = new EdgewitStore(new EdgewitClient(config.edgewit), {
      readingsPrefix: config.edgewit.readingsPrefix,
      sensorNamesIndex: config.edgewit.sensorNamesIndex,
    });
    console.log(`Using Edgewit at ${config.edgewit.url}`);
    await this.retryUntilReady("Edgewit", () => store.ensureIndices());
    this.database = store;
    this.sensorService = new SensorService(store);
    this.webServer = new WebServer(store, this.sensorService);

    const buckets = new BucketPublisher(store, this.webServer);
    buckets.start();

    const ingester = new NatsIngester(config, store);
    ingester.on("stored", (reading: ExtendedSensorReading) => {
      buckets.markDirty();
      const age = Math.floor(Date.now() / 1000) - reading.timestamp;
      if (age <= LIVE_PUSH_MAX_AGE_SECONDS) {
        this.webServer.broadcastToClients(reading);
      }
    });
    await this.retryUntilReady("NATS", () => ingester.start());
    this.ingester = ingester;

    await runRetention(store, config.edgewit.retentionMonths);
    scheduleRetention(store, config.edgewit.retentionMonths);

    this.webServer.setHealthCheck(async () => {
      const edgewit = await store.isHealthy();
      return { healthy: edgewit, edgewit, ingest: ingester.stats };
    });
  }

  // Legacy MQTT (Mosquitto) -> SQLite pipeline, kept until the Edgewit
  // pipeline has been soaked. The default (STORAGE=sqlite).
  private async initSqlite(): Promise<void> {
    this.validateEnvironment();
    console.log("🗃️ Initializing database...");
    const database = new Database(process.env.DB_PATH || "data/ruuvi.db");
    await database.initialize();
    this.database = database;
    this.sensorService = new SensorService(database);
    this.mqttClient = new MQTTClient();
    this.webServer = new WebServer(database, this.sensorService);
    this.setupMqttHandlers(this.mqttClient, database);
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

  private validateEnvironment(): void {
    // const requiredVars = ["MQTT_HOST", "MQTT_PORT", "MQTT_USER", "MQTT_PASS"];
    // const missing = requiredVars.filter((varName) => !process.env[varName]);

    // if (missing.length > 0) {
    //   throw new Error(
    //     `Missing required environment variables: ${missing.join(", ")}`,
    //   );
    // }

    if (process.env.MQTT_PASS === "GENERATED_DURING_SETUP") {
      throw new Error(
        "MQTT password not configured. Please run setup script first.",
      );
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

  private setupMqttHandlers(mqttClient: MQTTClient, database: Database): void {
    mqttClient.on("sensorData", (sensorData: SensorDataEvent) => {
      const invalid = findInvalidField(
        sensorData,
        Math.floor(Date.now() / 1000),
      );
      if (invalid) {
        console.warn(`Invalid sensor data (${invalid}), ignoring`);
        return;
      }
      try {
        database.saveSensorData(sensorData);
        this.webServer.broadcastToClients(sensorData);
      } catch (error) {
        console.error("Error processing sensor data:", error);
      }
    });
    mqttClient.on("error", (error) => {
      console.error("🔴 MQTT error:", error);
    });
  }

  private shutdown(exitCode: number = 0): void {
    if (this.isShuttingDown) {
      return;
    }

    this.isShuttingDown = true;
    console.log("🔄 Shutting down server...");

    // Close components gracefully
    try {
      this.mqttClient?.disconnect();
      void this.ingester?.stop();
    } catch (error) {
      console.error("Error disconnecting MQTT client:", error);
    }

    try {
      if (this.webServer) {
        this.webServer.close();
      }
    } catch (error) {
      console.error("Error closing web server:", error);
    }

    try {
      if (this.database) {
        this.database.close();
      }
    } catch (error) {
      console.error("Error closing database:", error);
    }

    console.log("Server shutdown complete");
    process.exit(exitCode);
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
