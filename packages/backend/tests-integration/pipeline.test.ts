import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mqtt from "mqtt";
import type { NatsConnection } from "@nats-io/transport-node";
import { jetstreamManager } from "@nats-io/jetstream";
import { loadPipelineConfig } from "../src/config.js";
import { EdgewitClient } from "../src/edgewit/client.js";
import { EdgewitStore } from "../src/edgewit/edgewit-store.js";
import { NatsIngester } from "../src/ingest/nats-ingester.js";
import { connectNats } from "../src/nats-connection.js";
import { prepareReindex } from "../src/reindex.js";
import { openSensorNames } from "../src/sensor-names.js";
import { HourlyRollup } from "../src/rollup/hourly-rollup.js";
import { gatewayPayload } from "../tests/fixtures/gateway.js";

// Gateway -> NATS MQTT -> JetStream -> ingester -> Edgewit -> hourly rollups
// -> store queries, sensor names in NATS KV, and a rebuild of Edgewit by
// replaying the stream.
// Needs: NATS_URL, NATS_USER/NATS_PASS (backend user), MQTT_URL,
// MQTT_USER/MQTT_PASS (gateway user), EDGEWIT_URL, EDGEWIT_TOKEN.

const env = process.env;
const run = env.MQTT_URL && env.EDGEWIT_URL ? describe : describe.skip;
const GATEWAY = "A1:B2:C3:D4:E5:F6";
const TAG_A = "c1:2b:3c:4d:5e:6f";
const TAG_B = "d1:2b:3c:4d:5e:6f";

run("pipeline against real NATS and Edgewit", () => {
  const prefix = `it-readings-${Date.now()}`;
  const hourlyPrefix = prefix.replace("readings", "hourly");
  const config = loadPipelineConfig({
    ...env,
    EDGEWIT_READINGS_PREFIX: prefix,
    EDGEWIT_HOURLY_PREFIX: hourlyPrefix,
  });
  const client = new EdgewitClient(config.edgewit);
  const store = new EdgewitStore(client, config.edgewit);
  const rollup = new HourlyRollup(store);
  const now = Math.floor(Date.now() / 1000);
  const statusTopic = `ruuvi/${GATEWAY}/gw_status`;
  let connection: NatsConnection;
  let gateway: mqtt.MqttClient;
  let ingester: NatsIngester;

  // The Ruuvi Gateway publishes readings with QoS 0 (its firmware has no
  // QoS setting), uses a clean session, and keeps a retained status.
  const publish = (tag: string, ts: number, qos: 0 | 1 = 0) =>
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
    ingester = new NatsIngester(connection, config, store);
    ingester.on("stored", (reading) => rollup.markDirty(reading.timestamp));
    await ingester.start();
  };

  const weekTotal = async () =>
    (await store.getAggregatedHistoricalData("week")).reduce(
      (sum, row) => sum + row.dataPoints,
      0,
    );

  beforeAll(async () => {
    connection = await connectNats(config.nats, "it-backend");
    // Fresh stream so earlier runs do not replay into this one.
    await (await jetstreamManager(connection)).streams
      .delete(config.nats.stream)
      .catch(() => false);

    await store.ensureIndices();
    gateway = await mqtt.connectAsync(env.MQTT_URL!, {
      username: env.MQTT_USER!,
      password: env.MQTT_PASS!,
      clientId: "it-gateway",
      clean: true,
      will: { topic: statusTopic, payload: Buffer.from('{"state": "offline"}'), qos: 1, retain: true },
    });
    await startIngester();
  });

  afterAll(async () => {
    await ingester?.stop();
    await gateway?.publishAsync(statusTopic, "", { retain: true }); // clear it
    await gateway?.endAsync();
    await connection?.close();
    await client.send("DELETE", `/${prefix}-*,${hourlyPrefix}-*`);
  });

  it("stores every reading exactly once and skips gateway status", async () => {
    await gateway.publishAsync(statusTopic, '{"state": "online"}', {
      qos: 0,
      retain: true,
    });
    // Tag A every 5 s: all 7 are kept, no sampling.
    for (const offset of [40, 35, 30, 25, 20, 15, 10]) {
      await publish(TAG_A, now - offset);
    }
    await publish(TAG_A, now - 40, 1); // the same advert from a second gateway
    await publish(TAG_B, now - 5);
    await waitForCount(8);
    expect(ingester.stats.duplicates).toBeGreaterThanOrEqual(1);
    expect(ingester.stats.skipped).toBeGreaterThanOrEqual(1);
    expect(ingester.stats.terminated).toBe(0);
  });

  it("serves the dashboard queries, long views from hourly rollups", async () => {
    await rollup.run();
    expect(await weekTotal()).toBe(8);
    const week = await store.getAggregatedHistoricalData("week");
    const raw = await store.getAggregatedHistoricalData("hour");
    const avg = (rows: typeof raw, mac: string) => {
      const mine = rows.filter((r) => r.sensorMac === mac);
      const n = mine.reduce((sum, r) => sum + r.dataPoints, 0);
      return mine.reduce((sum, r) => sum + r.avgTemperature * r.dataPoints, 0) / n;
    };
    expect(avg(week, TAG_A)).toBeCloseTo(avg(raw, TAG_A), 2);
    expect((await store.getRecentBuckets("week")).length).toBeGreaterThan(0);
    expect(await rollup.reconcile(now - 3600, now)).toBe(0);

    const latest = await store.getLatestSensorReadings();
    expect(latest.map((r) => [r.sensorMac, r.timestamp])).toEqual([
      [TAG_A, now - 10],
      [TAG_B, now - 5],
    ]);
    const hour = await store.getAggregatedHistoricalData("hour");
    const total = hour.reduce((sum, row) => sum + row.dataPoints, 0);
    expect(total).toBe(8);
    expect(hour[0]!.avgTemperature).toBe(23.36);

    // The open and previous bucket only, for live chart updates.
    const recent = await store.getRecentBuckets("hour");
    expect(recent.reduce((sum, row) => sum + row.dataPoints, 0)).toBe(8);
    expect(recent.every((row) => row.timestamp >= now - 600)).toBe(true);
  });

  it("keeps sensor names in the NATS key-value bucket", async () => {
    const names = await openSensorNames(connection, config.nats.namesBucket);
    await names.setSensorName(TAG_A, "Sauna");
    await names.setSensorName(TAG_A, "Living room");
    const mine = (await names.getSensorNames()).filter(
      (n) => n.sensorMac === TAG_A,
    );
    expect(mine).toMatchObject([{ customName: "Living room" }]);
    expect(mine[0]!.createdAt).toBeLessThanOrEqual(mine[0]!.updatedAt);
    await names.deleteSensorName(TAG_A);
    expect(
      (await names.getSensorNames()).some((n) => n.sensorMac === TAG_A),
    ).toBe(false);
  });

  it("buffers in JetStream while the ingester is down, then catches up", async () => {
    await ingester.stop();
    for (const offset of [0, 10, 20]) {
      await publish(TAG_B, now + offset - 30);
    }
    expect(await count()).toBe(8);
    await startIngester();
    await waitForCount(11);

    // A crash before the rollup ran is caught by reconcile.
    const lost = new HourlyRollup(store);
    expect(await lost.reconcile(now - 3600, now)).toBeGreaterThan(0);
    await lost.run();
    expect(await weekTotal()).toBe(11);
  });

  it("rebuilds Edgewit by replaying the stream", async () => {
    await ingester.stop();
    const result = await prepareReindex(connection, config.nats, store);
    expect(result.deletedConsumer).toBe(true);
    expect(result.deletedIndices.length).toBeGreaterThan(0);
    expect(await count()).toBe(0);

    expect(await weekTotal()).toBe(0);
    await startIngester();
    await waitForCount(11);
    await rollup.run();
    expect(await weekTotal()).toBe(11);
    const latest = await store.getLatestSensorReadings();
    expect(latest.map((r) => [r.sensorMac, r.timestamp])).toEqual([
      [TAG_A, now - 10],
      [TAG_B, now - 5],
    ]);
  });
});
