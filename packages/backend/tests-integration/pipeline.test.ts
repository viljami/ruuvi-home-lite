import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mqtt from "mqtt";
import { connect } from "@nats-io/transport-node";
import { jetstreamManager } from "@nats-io/jetstream";
import { loadPipelineConfig } from "../src/config.js";
import { EdgewitClient } from "../src/edgewit/client.js";
import { EdgewitStore } from "../src/edgewit/edgewit-store.js";
import { NatsIngester } from "../src/ingest/nats-ingester.js";
import { gatewayPayload } from "../tests/fixtures/gateway.js";

// Gateway -> NATS MQTT -> JetStream -> ingester -> Edgewit -> store queries.
// Needs: NATS_URL, NATS_USER/NATS_PASS (ingest user), MQTT_URL,
// MQTT_USER/MQTT_PASS (gateway user), EDGEWIT_URL, EDGEWIT_TOKEN.

const env = process.env;
const run = env.MQTT_URL && env.EDGEWIT_URL ? describe : describe.skip;
const GATEWAY = "A1:B2:C3:D4:E5:F6";
const TAG_A = "c1:2b:3c:4d:5e:6f";
const TAG_B = "d1:2b:3c:4d:5e:6f";

run("pipeline against real NATS and Edgewit", () => {
  const prefix = `it-readings-${Date.now()}`;
  const config = loadPipelineConfig({
    ...env,
    EDGEWIT_READINGS_PREFIX: prefix,
    EDGEWIT_SENSOR_NAMES_INDEX: `${prefix.replace("readings", "names")}`,
    SAMPLE_SECONDS: "10",
  });
  const client = new EdgewitClient(config.edgewit);
  const store = new EdgewitStore(client, {
    readingsPrefix: prefix,
    sensorNamesIndex: `${prefix.replace("readings", "names")}`,
  });
  const now = Math.floor(Date.now() / 1000);
  let gateway: mqtt.MqttClient;
  let ingester: NatsIngester;

  const publish = (tag: string, ts: number, qos: 0 | 1 = 1) =>
    gateway.publishAsync(
      `ruuvi/${GATEWAY}/${tag.toUpperCase()}`,
      Buffer.from(gatewayPayload(ts)),
      { qos },
    );

  const count = async () =>
    (
      await client.expect("POST", `/${prefix}-*/_count`, {
        query: { match_all: {} },
      })
    ).body.count;

  const waitForCount = async (expected: number) => {
    for (let i = 0; i < 100; i++) {
      if ((await count()) === expected) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(await count()).toBe(expected);
  };

  const startIngester = async () => {
    ingester = new NatsIngester(config, store);
    await ingester.start();
  };

  beforeAll(async () => {
    // Fresh stream so earlier runs do not replay into this one.
    const nc = await connect({
      servers: config.nats.servers,
      user: config.nats.user!,
      pass: config.nats.pass!,
    });
    await (await jetstreamManager(nc)).streams
      .delete(config.nats.stream)
      .catch(() => false);
    await nc.close();

    await store.ensureIndices();
    gateway = await mqtt.connectAsync(env.MQTT_URL!, {
      username: env.MQTT_USER!,
      password: env.MQTT_PASS!,
      clientId: "it-gateway",
    });
    await startIngester();
  });

  afterAll(async () => {
    await ingester?.stop();
    await gateway?.endAsync();
    await client.send(
      "DELETE",
      `/${prefix}-*,${prefix.replace("readings", "names")}`,
    );
  });

  it("stores sampled readings exactly once, QoS 0 and 1", async () => {
    // Tag A every 5 s: 10 s sampling keeps -40, -30, -20, -10.
    for (const offset of [40, 35, 30, 25, 20, 15, 10]) {
      await publish(TAG_A, now - offset);
    }
    await publish(TAG_A, now - 40); // the same advert from a second gateway
    await publish(TAG_B, now - 5, 0);
    await waitForCount(5);
    expect(ingester.stats.duplicates).toBeGreaterThanOrEqual(1);
  });

  it("serves the dashboard queries", async () => {
    const latest = await store.getLatestSensorReadings();
    expect(latest.map((r) => [r.sensorMac, r.timestamp])).toEqual([
      [TAG_A, now - 10],
      [TAG_B, now - 5],
    ]);
    const hour = await store.getAggregatedHistoricalData("hour");
    const total = hour.reduce((sum, row) => sum + row.dataPoints, 0);
    expect(total).toBe(5);
    expect(hour[0]!.avgTemperature).toBe(23.36);

    // The open and previous bucket only, for live chart updates.
    const recent = await store.getRecentBuckets("hour");
    expect(recent.reduce((sum, row) => sum + row.dataPoints, 0)).toBe(5);
    expect(recent.every((row) => row.timestamp >= now - 600)).toBe(true);
  });

  it("keeps sensor names", async () => {
    await store.setSensorName(TAG_A, "Sauna");
    await store.setSensorName(TAG_A, "Living room");
    const names = await store.getSensorNames();
    expect(names).toMatchObject([
      { sensorMac: TAG_A, customName: "Living room" },
    ]);
    expect(names[0]!.createdAt).toBeLessThanOrEqual(names[0]!.updatedAt);
    await store.deleteSensorName(TAG_A);
    expect(await store.getSensorNames()).toEqual([]);
  });

  it("buffers in JetStream while the ingester is down, then catches up", async () => {
    await ingester.stop();
    for (const offset of [0, 10, 20]) {
      await publish(TAG_B, now + offset - 30);
    }
    expect(await count()).toBe(5);
    await startIngester();
    await waitForCount(8);
  });
});
