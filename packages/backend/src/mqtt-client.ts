import * as mqtt from "mqtt";
import { EventEmitter } from "events";
import { parseGatewayMessage } from "./gateway-message.js";
import type { ExtendedSensorReading } from "@ruuvi-home/shared";

// Type alias for backward compatibility
export type SensorDataEvent = ExtendedSensorReading;

export class MQTTClient extends EventEmitter {
  private mqttClient!: mqtt.MqttClient;

  constructor() {
    super();
    this.setupMQTT();
  }

  private setupMQTT(): void {
    const port = parseInt(process.env.MQTT_PORT || "8883");
    const isSecure = port === 8883 || process.env.MQTT_TLS === "true";
    const username = process.env.MQTT_USER || "ruuvi";
    const password = process.env.MQTT_PASS || "";

    console.log(
      `🔗 Connecting to MQTT broker: ${isSecure ? "secure" : "insecure"} mode`,
    );

    const options: mqtt.IClientOptions = {
      host: process.env.MQTT_HOST || "localhost",
      port: port,
      protocol: isSecure ? "mqtts" : "mqtt",
      connectTimeout: 30 * 1000,
      keepalive: 60,
      clean: true,
      reconnectPeriod: 5000,
      clientId: `ruuvi-home-${Math.random().toString(16).substr(2, 8)}`,
      username,
      password,
    };

    // Add TLS options for secure connections
    if (isSecure) {
      options.rejectUnauthorized = false; // For self-signed certs
    }

    this.mqttClient = mqtt.connect(options);

    this.mqttClient.on("connect", () => {
      console.log("MQTT connected");
      this.mqttClient.subscribe("ruuvi/+/+", { qos: 1 });
      this.mqttClient.subscribe("gateway/+/+", { qos: 1 });
      this.mqttClient.subscribe("ruuvi/+", { qos: 1 }); // Legacy single-level support
      this.emit("connect");
    });

    this.mqttClient.on("message", (topic: string, message: Buffer) => {
      const result = parseGatewayMessage(
        topic,
        message,
        Math.floor(Date.now() / 1000),
      );
      if (result.ok) {
        this.emit("sensorData", result.reading);
      } else {
        console.warn(`Ignoring MQTT message on ${topic}: ${result.reason}`);
      }
    });

    this.mqttClient.on("error", (error) => {
      console.error("MQTT connection error:", error);
      this.emit("error", error);
    });

    this.mqttClient.on("close", () => {
      console.log("MQTT connection closed");
      this.emit("disconnected");
    });
  }

  disconnect(): void {
    if (this.mqttClient) {
      this.mqttClient.end();
    }
  }
}
