import WebSocket, { WebSocketServer } from "ws";
import { createServer as createHttpServer } from "http";
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import * as path from "path";
import { fileURLToPath } from "url";
import { EventEmitter } from "events";
import {
  BUCKET_SECONDS,
  rangeSeconds,
  type AggregatedDataRow,
  type ReadingStore,
} from "./sensor-store.js";
import { SensorService } from "./sensor-service.js";
import type {
  SensorReading,
  TimeRange,
  AggregatedSensorData,
  HistoricalDataMessage,
  BucketUpdateMessage,
  SensorDataMessage,
  LatestReadingsMessage,
  AdminAuthResultMessage,
  SensorNamesMessage,
  SensorNameSetMessage,
  SensorNameDeletedMessage,
  ErrorMessage,
} from "@ruuvi-home/shared";
import { pickAirQuality } from "./air-quality.js";
import { httpsOrRedirect } from "./web/https-or-redirect.js";
import { ensureSelfSigned } from "./web/self-signed.js";
import { RequestThrottle } from "./web/request-throttle.js";
import { loadWebConfig, type WebConfig } from "./config.js";

// The built dashboard. The Docker image sets PUBLIC_DIR=/app/public; in the
// monorepo it is packages/frontend/dist, next to this package's dist/.
const {
  PUBLIC_DIR = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../frontend/dist",
  ),
  PORT = 3000,
} = process.env;
const resolvedPublicDir = path.resolve(PUBLIC_DIR);
console.log(`Serving the dashboard from ${resolvedPublicDir}`);

// Type alias for backward compatibility
export type ClientData = SensorReading;

function toAggregatedSensorData(row: AggregatedDataRow): AggregatedSensorData {
  return { ...row, count: row.dataPoints, isAggregated: true };
}

// Returns pipeline status for GET /api/health; `healthy` sets 200 or 503.
export type HealthCheck = () => Promise<
  { healthy: boolean } & Record<string, unknown>
>;

interface ClientState {
  ws: WebSocket;
  timeRange: string;
  lastActivity: number;
  historyThrottle: RequestThrottle;
  latestThrottle: RequestThrottle;
}

export class WebServer extends EventEmitter {
  private database: ReadingStore;
  private sensorService: SensorService;
  private wss!: WebSocketServer;
  private httpServer: any;
  // What listens on PORT: the HTTP server, or the HTTPS-or-redirect one.
  private listener: { close(): void } | null = null;
  private clientStates: Map<WebSocket, ClientState> = new Map();

  private healthCheck: HealthCheck | null = null;

  constructor(
    database: ReadingStore,
    sensorService: SensorService,
    private readonly config: WebConfig = loadWebConfig(),
  ) {
    super();
    this.database = database;
    this.sensorService = sensorService;
    this.setupHttpServer();
    this.setupWebSocket();
  }

  // HTTPS when the certificates are there (made on first start when
  // WEB_HTTPS=true); plain HTTP on the same port is then redirected to it.
  // Without them, or with WEB_HTTPS=false, plain HTTP.
  private setupHttpServer(): void {
    const webCertPath = join(PUBLIC_DIR, "../certs/web-server.crt");
    const webKeyPath = join(PUBLIC_DIR, "../certs/web-server.key");
    if (process.env.WEB_HTTPS === "true") {
      try {
        if (ensureSelfSigned(webCertPath, webKeyPath)) {
          console.log("Made a self-signed certificate for HTTPS");
        }
      } catch (error) {
        console.error("Could not make a certificate:", String(error));
      }
    }

    const https = process.env.WEB_HTTPS !== "false";
    if (https && existsSync(webCertPath) && existsSync(webKeyPath)) {
      const { server, https } = httpsOrRedirect(
        { key: readFileSync(webKeyPath), cert: readFileSync(webCertPath) },
        this.handleHttpRequest.bind(this),
      );
      this.httpServer = https;
      this.listener = server;
      server.listen(Number(PORT), "0.0.0.0", () => {
        console.log(
          `Serving HTTPS on port ${PORT}; plain HTTP is redirected to it`,
        );
      });
    } else {
      this.httpServer = createHttpServer(this.handleHttpRequest.bind(this));
      this.listener = this.httpServer;
      this.httpServer.listen(Number(PORT), "0.0.0.0", () => {
        console.log(`Serving HTTP on port ${PORT}`);
      });
    }
  }

  private setupWebSocket(): void {
    this.wss = new WebSocketServer({ server: this.httpServer });

    this.wss.on("connection", (ws: WebSocket) => {
      console.log("WebSocket client connected");

      // Initialize client state
      this.clientStates.set(ws, {
        ws: ws,
        timeRange: "day", // default
        lastActivity: Date.now(),
        historyThrottle: new RequestThrottle(this.config.historyMinIntervalMs),
        latestThrottle: new RequestThrottle(this.config.latestMinIntervalMs),
      });

      ws.on("message", (message: string) => {
        try {
          // Limit message size to prevent DoS
          if (message.length > 1024) {
            console.warn("WebSocket message too large, ignoring");
            return;
          }

          const request = JSON.parse(message.toString());

          // Validate request structure
          if (!request || typeof request !== "object") {
            console.warn("Invalid WebSocket request format");
            return;
          }

          // Only allow specific request types
          if (request.type === "getData") {
            // Validate timeRange parameter
            const allowedRanges = ["hour", "day", "week", "month", "year"];
            const timeRange = request.timeRange || "day";

            if (!allowedRanges.includes(timeRange)) {
              console.warn("Invalid time range requested:", timeRange);
              return;
            }

            // Update client state with current time range
            const clientState = this.clientStates.get(ws);
            if (clientState) {
              clientState.timeRange = timeRange;
              clientState.lastActivity = Date.now();
              clientState.historyThrottle.run(() =>
                this.sendHistoricalData(ws, timeRange),
              );
            }
          } else if (request.type === "getLatestReadings") {
            this.clientStates
              .get(ws)
              ?.latestThrottle.run(() => this.sendLatestReadings(ws));
          } else if (request.type === "adminAuth") {
            this.handleAdminAuth(ws, request.password);
          } else if (request.type === "getSensorNames") {
            this.sendSensorNames(ws);
          } else if (request.type === "setSensorName") {
            this.handleSetSensorName(
              ws,
              request.sensorMac,
              request.customName,
              request.adminToken,
            );
          } else if (request.type === "deleteSensorName") {
            this.handleDeleteSensorName(
              ws,
              request.sensorMac,
              request.adminToken,
            );
          } else {
            console.warn("Unknown WebSocket request type:", request.type);
          }
        } catch (error) {
          console.error("WebSocket message error:", error);
          // Don't send error details to client for security
        }
      });

      ws.on("close", () => {
        console.log("WebSocket client disconnected");
        // Clean up client state
        const state = this.clientStates.get(ws);
        state?.historyThrottle.cancel();
        state?.latestThrottle.cancel();
        this.clientStates.delete(ws);
      });
    });
  }

  private handleHttpRequest(req: any, res: any): void {
    // Add CORS and security headers for local network access
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS, POST",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
      // Security headers
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      // "X-XSS-Protection": "1; mode=block",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      // "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss: ws:",
      // "Referrer-Policy": "strict-origin-when-cross-origin"
    };

    // Handle preflight requests
    if (req.method === "OPTIONS") {
      res.writeHead(200, corsHeaders);
      res.end();
      return;
    }

    // Only allow GET requests for security
    if (req.method !== "GET") {
      res.writeHead(405, { ...corsHeaders, Allow: "GET, OPTIONS" });
      res.end("Method Not Allowed");
      return;
    }

    if (req.url === "/api/health" && this.healthCheck) {
      this.healthCheck()
        .then((status) => {
          res.writeHead(status.healthy ? 200 : 503, {
            ...corsHeaders,
            "Content-Type": "application/json",
          });
          res.end(JSON.stringify(status));
        })
        .catch(() => {
          res.writeHead(503, corsHeaders);
          res.end();
        });
      return;
    }

    // Sanitize and validate file path to prevent directory traversal
    let filePath = req.url === "/" ? "/index.html" : req.url;

    // Remove query parameters and fragments for security
    filePath = filePath.split("?")[0].split("#")[0];

    // Normalize path to prevent directory traversal
    filePath = filePath.replace(/\.\./g, "").replace(/\/+/g, "/");

    // Only allow specific file extensions
    const allowedExtensions = [
      ".html",
      ".js",
      ".css",
      ".json",
      ".ico",
      ".png",
      ".jpg",
      ".svg",
    ];
    const fileExtension = filePath.substring(filePath.lastIndexOf("."));

    if (
      filePath !== "/index.html" &&
      !allowedExtensions.includes(fileExtension)
    ) {
      res.writeHead(403, corsHeaders);
      res.end("Forbidden file type");
      return;
    }

    const fullPath = join(PUBLIC_DIR, filePath);
    // Ensure the resolved path stays within public directory
    const resolvedPath = path.resolve(fullPath);

    if (!resolvedPath.startsWith(resolvedPublicDir)) {
      res.writeHead(403, corsHeaders);
      res.end("Access denied");
      return;
    }

    if (existsSync(fullPath)) {
      const content = readFileSync(fullPath);
      const ext = filePath.split(".").pop();
      const contentType =
        ext === "html"
          ? "text/html"
          : ext === "js"
            ? "application/javascript"
            : ext === "css"
              ? "text/css"
              : "text/plain";

      res.writeHead(200, {
        "Content-Type": contentType,
        ...corsHeaders,
      });
      res.end(content);
    } else {
      res.writeHead(404, corsHeaders);
      res.end("Not found");
    }
  }

  broadcastToClients(data: ClientData): void {
    // Validate input data before broadcasting
    if (!data || typeof data !== "object") {
      console.error("Invalid client data provided");
      return;
    }

    // Sanitize and validate data fields
    const sanitizedMac = (data.sensorMac || "").replace(/[^a-f0-9:-]/gi, "");
    const temperature =
      typeof data.temperature === "number" && !isNaN(data.temperature)
        ? Math.round(data.temperature * 100) / 100
        : null;
    const humidity =
      typeof data.humidity === "number" && !isNaN(data.humidity)
        ? Math.round(data.humidity * 100) / 100
        : null;
    const timestamp =
      typeof data.timestamp === "number" && data.timestamp > 0
        ? data.timestamp
        : Math.floor(Date.now() / 1000);

    // Only send what the dashboard shows: temperature, humidity, a Ruuvi
    // Air's air quality, the time and the sensor.
    const clientData = {
      sensorMac: sanitizedMac,
      temperature: temperature || 0.0,
      humidity: humidity,
      timestamp: timestamp,
      ...pickAirQuality(data),
    };

    try {
      // ZERO POLLING: Smart broadcasting - only send real-time data
      // Client is responsible for aggregating and maintaining its own view
      this.smartBroadcastRealTimeData(clientData);
    } catch (error) {
      console.error("Error broadcasting to clients:", error);
    }
  }

  private async sendHistoricalData(
    ws: WebSocket,
    timeRange: string,
  ): Promise<void> {
    try {
      const rows = await this.database.getAggregatedHistoricalData(timeRange);

      const aggregatedData = rows.map(toAggregatedSensorData);

      // Limit response size: the year view of 20 sensors is 7,300 rows.
      const maxRows = 10_000;
      const limitedRows = aggregatedData.slice(0, maxRows);

      const response: HistoricalDataMessage = {
        type: "historicalData",
        data: limitedRows,
        truncated: aggregatedData.length > maxRows,
        timeRange: timeRange as TimeRange,
        bucketSize:
          BUCKET_SECONDS[timeRange as TimeRange] ?? BUCKET_SECONDS.day,
        rangeSeconds: rangeSeconds(timeRange as TimeRange),
        aggregated: true,
      };

      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(response));
      }
    } catch (error) {
      console.error("Error getting historical data:", error);
      // Send generic error to client without details
      if (ws.readyState === WebSocket.OPEN) {
        const errorMessage: ErrorMessage = {
          type: "error",
          message: "Failed to retrieve data",
        };
        ws.send(JSON.stringify(errorMessage));
      }
    }
  }

  private async sendLatestReadings(ws: WebSocket): Promise<void> {
    try {
      const readings = await this.database.getLatestSensorReadings();

      const response: LatestReadingsMessage = {
        type: "latestReadings",
        data: readings,
        timestamp: Math.floor(Date.now() / 1000),
      };

      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(response));
      }
    } catch (error) {
      console.error("Error getting latest readings:", error);
      if (ws.readyState === WebSocket.OPEN) {
        const errorMessage: ErrorMessage = {
          type: "error",
          message: "Failed to retrieve latest readings",
        };
        ws.send(JSON.stringify(errorMessage));
      }
    }
  }

  private handleAdminAuth(ws: WebSocket, password: string): void {
    const result = this.sensorService.authenticateAdmin(password);

    if (result.success && result.token) {
      (ws as any).adminToken = result.token;
    }

    if (ws.readyState === WebSocket.OPEN) {
      const response: AdminAuthResultMessage = {
        type: "adminAuthResult",
        success: result.success,
        ...(result.token && { token: result.token }),
        ...(result.message && { message: result.message }),
      };
      ws.send(JSON.stringify(response));
    }
  }

  private async sendSensorNames(ws: WebSocket): Promise<void> {
    try {
      const sensorNames = await this.sensorService.getSensorNames();

      if (ws.readyState === WebSocket.OPEN) {
        const response: SensorNamesMessage = {
          type: "sensorNames",
          data: sensorNames,
        };
        ws.send(JSON.stringify(response));
      }
    } catch (error) {
      console.error("Error getting sensor names:", error);
      if (ws.readyState === WebSocket.OPEN) {
        const errorMessage: ErrorMessage = {
          type: "error",
          message: "Failed to retrieve sensor names",
        };
        ws.send(JSON.stringify(errorMessage));
      }
    }
  }

  private async handleSetSensorName(
    ws: WebSocket,
    sensorMac: string,
    customName: string,
    adminToken: string,
  ): Promise<void> {
    const result = await this.sensorService.setSensorName(
      sensorMac,
      customName,
      adminToken,
    );

    if (ws.readyState === WebSocket.OPEN) {
      if (result.success) {
        const response: SensorNameSetMessage = {
          type: "sensorNameSet",
          success: true,
          sensorMac: result.sensorMac!,
          customName: result.customName!,
        };
        ws.send(JSON.stringify(response));

        // Send updated sensor names to all clients
        this.broadcastSensorNames();
      } else {
        const errorMessage: ErrorMessage = {
          type: "error",
          message: result.message!,
        };
        ws.send(JSON.stringify(errorMessage));
      }
    }
  }

  private async handleDeleteSensorName(
    ws: WebSocket,
    sensorMac: string,
    adminToken: string,
  ): Promise<void> {
    const result = await this.sensorService.deleteSensorName(
      sensorMac,
      adminToken,
    );

    if (ws.readyState === WebSocket.OPEN) {
      if (result.success) {
        const response: SensorNameDeletedMessage = {
          type: "sensorNameDeleted",
          success: true,
          sensorMac: result.sensorMac!,
        };
        ws.send(JSON.stringify(response));

        // Send updated sensor names to all clients
        this.broadcastSensorNames();
      } else {
        const errorMessage: ErrorMessage = {
          type: "error",
          message: result.message!,
        };
        ws.send(JSON.stringify(errorMessage));
      }
    }
  }

  private async broadcastSensorNames(): Promise<void> {
    try {
      const sensorNames = await this.sensorService.getSensorNames();
      const message: SensorNamesMessage = {
        type: "sensorNames",
        data: sensorNames,
      };

      this.wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          try {
            client.send(JSON.stringify(message));
          } catch (error) {
            console.error("Error broadcasting sensor names:", error);
          }
        }
      });
    } catch (error) {
      console.error("Failed to broadcast sensor names:", error);
    }
  }

  private smartBroadcastRealTimeData(clientData: ClientData): void {
    const sensorDataWithAge = {
      ...clientData,
      secondsAgo: 0, // Real-time data is always "now"
    };

    const message: SensorDataMessage = {
      type: "sensorData",
      data: sensorDataWithAge,
    };
    const messageStr = JSON.stringify(message);

    this.clientStates.forEach((_clientState, client) => {
      if (client.readyState === WebSocket.OPEN) {
        try {
          // Send real-time data - client will update its local state
          client.send(messageStr);
        } catch (error) {
          console.error("Error sending real-time data to client:", error);
        }
      }
    });
  }

  // Time ranges that at least one connected client is viewing.
  activeTimeRanges(): TimeRange[] {
    const ranges = new Set<TimeRange>();
    this.clientStates.forEach((state) =>
      ranges.add(state.timeRange as TimeRange),
    );
    return [...ranges];
  }

  // Sends server-computed newest buckets to the clients viewing `timeRange`.
  sendBucketUpdate(timeRange: TimeRange, rows: AggregatedDataRow[]): void {
    const message: BucketUpdateMessage = {
      type: "bucketUpdate",
      data: {
        timeRange,
        bucketSize: BUCKET_SECONDS[timeRange],
        rangeSeconds: rangeSeconds(timeRange),
        buckets: rows.map(toAggregatedSensorData),
      },
    };
    const text = JSON.stringify(message);
    this.clientStates.forEach((state, client) => {
      if (
        state.timeRange === timeRange &&
        client.readyState === WebSocket.OPEN
      ) {
        client.send(text);
      }
    });
  }

  setHealthCheck(check: HealthCheck): void {
    this.healthCheck = check;
  }

  getConnectedClients(): number {
    return this.wss.clients.size;
  }

  close(): void {
    this.clientStates.forEach((state) => {
      state.historyThrottle.cancel();
      state.latestThrottle.cancel();
    });
    this.clientStates.clear();
    this.wss.close();
    this.listener?.close();
  }
}
