import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mqtt from "mqtt";
import type { NatsConnection } from "@nats-io/transport-node";
import { jetstreamManager } from "@nats-io/jetstream";
import { loadPipelineConfig } from "../src/config.js";
import { EdgewitClient } from "../src/edgewit/client.js";
import { EdgewitStore } from "../src/edgewit/edgewit-store.js";
import { NatsIngester } from "../src/ingest/nats-ingester.js";
import { connectNats } from "../src/nats-connection.js";
import { prepareReindex, rebuildReason } from "../src/reindex.js";
import { openSensorNames } from "../src/sensor-names.js";
import { RollupKeeper } from "../src/rollup/rollup-keeper.js";
import { HOUR } from "../src/rollup/rollup-job.js";
import { gatewayPayload } from "../tests/fixtures/gateway.js";

// Gateway -> NATS MQTT -> JetStream -> ingester -> Edgewit (one readings
// index with retention, an Edgewit rollup job) -> store queries, sensor names
// in NATS KV, and a rebuild of Edgewit by replaying the stream.
// Needs: NATS_URL, NATS_USER/NATS_PASS (backend user), MQTT_URL,
// MQTT_USER/MQTT_PASS (gateway user), EDGEWIT_URL and EDGEWIT_PASSWORD (of
// the user admin, or EDGEWIT_USERNAME), and an Edgewit 3.

const env = process.env;
const run = env.MQTT_URL && env.EDGEWIT_URL ? describe : describe.skip;
const GATEWAY = "A1:B2:C3:D4:E5:F6";
const TAG_A = "c1:2b:3c:4d:5e:6f";
const TAG_B = "d1:2b:3c:4d:5e:6f";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowSeconds = () => Math.floor(Date.now() / 1000);

run("pipeline against real NATS and Edgewit", () => {
  const suffix = Date.now();
  const config = loadPipelineConfig({
    ...env,
    EDGEWIT_READINGS_INDEX: `it-readings-${suffix}`,
    EDGEWIT_HOURLY_INDEX: `it-hourly-${suffix}`,
  });
  const { readingsIndex, hourlyIndex } = config.edgewit;
  const client = new EdgewitClient(config.edgewit);
  // No delay: the job rolls up each hour as soon as it has ended.
  const store = new EdgewitStore(client, {
    ...config.edgewit,
    rollupDelaySeconds: 0,
  });
  let now = 0;
  let previousHour = 0; // a time in the hour before the current one
  const statusTopic = `ruuvi/${GATEWAY}/gw_status`;
  let connection: NatsConnection;
  let gateway: mqtt.MqttClient;
  let ingester: NatsIngester;
  let rollups: RollupKeeper;

  // The Ruuvi Gateway publishes readings with QoS 0 (its firmware has no
  // QoS setting), uses a clean session, and keeps a retained status.
  const publish = (tag: string, ts: number, qos: 0 | 1 = 0) =>
    gateway.publishAsync(
      `ruuvi/${GATEWAY}/${tag.toUpperCase()}`,
      Buffer.from(gatewayPayload(ts)),
      { qos },
    );

  const count = async (index = readingsIndex) =>
    (
      await client.expect("POST", `/${index}/_count`, undefined, [404])
    ).body?.count ?? 0;

  const waitForCount = async (expected: number) => {
    for (let i = 0; i < 100; i++) {
      if ((await count()) === expected) return;
      await sleep(200);
    }
    expect(await count()).toBe(expected);
  };

  const startIngester = async () => {
    ingester = new NatsIngester(connection, config, store);
    rollups = new RollupKeeper(
      store,
      () => ingester.stats.consumerPending === 0,
      { quietMs: 0, rebuildIntervalMs: 0 },
    );
    ingester.on("stored", (reading) => rollups.onStored(reading.timestamp));
    await rollups.check(); // learns the watermark before anything is stored
    await ingester.start();
  };

  // Waits until ingest has caught up, then lets the keeper act, then waits
  // for the job to roll up the hours before the current one.
  const rollUp = async () => {
    for (let i = 0; i < 50 && ingester.stats.consumerPending !== 0; i++) {
      await sleep(200);
    }
    await rollups.check();
    const target = Math.floor(nowSeconds() / HOUR) * HOUR;
    for (let i = 0; i < 150; i++) {
      const { watermark } = await store.rollupState();
      if (watermark !== null && watermark >= target) {
        await rollups.check(); // learns the watermark
        return;
      }
      await sleep(200);
    }
    throw new Error("the rollup job did not run");
  };

  const weekTotal = async () =>
    (await store.getAggregatedHistoricalData("week")).reduce(
      (sum, row) => sum + row.dataPoints,
      0,
    );

  beforeAll(async () => {
    // Readings may be at most an hour older than their arrival, so the
    // previous hour must still be within reach. And the "recent" readings
    // (up to 30 s before now) must be in the current hour, or the rollup
    // job rolls them up and they count as late.
    const intoHour = nowSeconds() % HOUR;
    if (intoHour > HOUR - 120) {
      await sleep((HOUR - intoHour + 62) * 1000);
    } else if (intoHour < 60) {
      await sleep((62 - intoHour) * 1000);
    }
    now = nowSeconds();
    previousHour = Math.floor(now / HOUR) * HOUR - 60;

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
  // The wait above can take three minutes.
  }, 240_000);

  afterAll(async () => {
    await ingester?.stop();
    await gateway?.publishAsync(statusTopic, "", { retain: true }); // clear it
    await gateway?.endAsync();
    await connection?.close();
    await store.deleteAllIndices();
  });

  it("keeps readings for the retention days, and applies a changed setting", async () => {
    const settings = async () =>
      (await client.expect("GET", `/${readingsIndex}/_settings`)).body[
        readingsIndex
      ].settings.index;
    expect(await settings()).toMatchObject({
      data: { retention: "1095" },
      timestamp_field: "timestamp",
    });
    await new EdgewitStore(client, { ...config.edgewit, retentionDays: 30 }).ensureIndices();
    expect((await settings()).data.retention).toBe("30");
    await store.ensureIndices();
    expect((await settings()).data.retention).toBe("1095");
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
    // Two readings in the previous hour, which the rollup job will cover.
    await publish(TAG_A, previousHour);
    await publish(TAG_A, previousHour + 10);
    await waitForCount(10);
    expect(ingester.stats.duplicates).toBeGreaterThanOrEqual(1);
    expect(ingester.stats.skipped).toBeGreaterThanOrEqual(1);
    expect(ingester.stats.terminated).toBe(0);
  });

  it("serves long views from the rollup job and newer readings", async () => {
    // Before the job exists the long views read every reading.
    expect(await weekTotal()).toBe(10);
    await rollUp();
    expect(await count(hourlyIndex)).toBeGreaterThan(0);
    // The summaries expire like the readings.
    const settings = await client.expect("GET", `/${hourlyIndex}/_settings`);
    expect(settings.body[hourlyIndex].settings.index.data.retention).toBe(
      String(config.edgewit.retentionDays),
    );
    expect(await weekTotal()).toBe(10);

    const week = await store.getAggregatedHistoricalData("week");
    const raw = await store.getAggregatedHistoricalData("day");
    const avg = (rows: typeof raw, mac: string) => {
      const mine = rows.filter((r) => r.sensorMac === mac);
      const n = mine.reduce((sum, r) => sum + r.dataPoints, 0);
      return mine.reduce((sum, r) => sum + r.avgTemperature * r.dataPoints, 0) / n;
    };
    expect(avg(week, TAG_A)).toBeCloseTo(avg(raw, TAG_A), 2);
    // A year bucket is a whole day: rollups and recent readings joined.
    const year = await store.getAggregatedHistoricalData("year");
    expect(year.filter((r) => r.sensorMac === TAG_A).length).toBeLessThanOrEqual(2);
    expect(year.reduce((sum, r) => sum + r.dataPoints, 0)).toBe(10);
    expect((await store.getRecentBuckets("week")).length).toBeGreaterThan(0);

    const latest = await store.getLatestSensorReadings();
    expect(latest.map((r) => [r.sensorMac, r.timestamp])).toEqual([
      [TAG_A, now - 10],
      [TAG_B, now - 5],
    ]);
    const hour = await store.getAggregatedHistoricalData("hour");
    // The last 60 minutes: the 8 recent readings, and the previous hour's
    // two when they are that recent.
    const inHour = now - previousHour < 3600 ? 10 : 8;
    expect(hour.reduce((sum, row) => sum + row.dataPoints, 0)).toBe(inHour);

    // The open and previous bucket only, for live chart updates.
    const recent = await store.getRecentBuckets("hour");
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

  it("keeps a sensor's colour through a rename and a new connection", async () => {
    const colorOf = async (mac: string) => {
      const names = await openSensorNames(connection, config.nats.namesBucket);
      return (await names.getSensorNames()).find((n) => n.sensorMac === mac)
        ?.color;
    };
    const names = await openSensorNames(connection, config.nats.namesBucket);
    await names.assignColors([TAG_B]);
    const color = await colorOf(TAG_B);
    expect(color).toMatch(/^#[0-9a-f]{6}$/);

    await names.assignColors([TAG_A, TAG_B]);
    await names.setSensorName(TAG_B, "Sauna");
    await names.deleteSensorName(TAG_B);
    expect(await colorOf(TAG_B)).toBe(color);
    expect(await colorOf(TAG_A)).not.toBe(color);
  });

  it("buffers in JetStream while the ingester is down, and rebuilds rollups for late readings", async () => {
    const watermark = (await store.rollupState()).watermark;
    await ingester.stop();
    for (const offset of [0, 10, 20]) {
      await publish(TAG_B, now + offset - 30);
    }
    await publish(TAG_B, previousHour + 20); // an hour already rolled up
    expect(await count()).toBe(10);
    await startIngester();
    await waitForCount(14);

    expect(watermark).toBeGreaterThan(previousHour);
    expect(rollups.status.lateReadings).toBe(1);
    await rollUp(); // rebuilds: deletes the job and its index, creates both
    expect(rollups.status.rebuilds).toBe(1);
    expect(await weekTotal()).toBe(14);
  });

  it("rebuilds Edgewit by replaying the stream, also from monthly indices of earlier versions", async () => {
    const legacy = `${readingsIndex}-2026.01`;
    await client.expect("PUT", `/${legacy}`, {});
    expect(await store.legacyIndices()).toEqual([legacy]);

    await ingester.stop();
    const result = await prepareReindex(connection, config.nats, store);
    expect(result.deletedConsumer).toBe(true);
    expect(result.deletedIndices.sort()).toEqual(
      [hourlyIndex, legacy, readingsIndex].sort(),
    );
    expect(await store.rollupState()).toMatchObject({ exists: false });
    expect(await store.legacyIndices()).toEqual([]);

    await store.ensureIndices();
    expect(await weekTotal()).toBe(0);
    await startIngester();
    await waitForCount(14);
    await rollUp();
    expect(await weekTotal()).toBe(14);
    const latest = await store.getLatestSensorReadings();
    expect(latest.map((r) => [r.sensorMac, r.timestamp])).toEqual([
      [TAG_A, now - 10],
      [TAG_B, now - 5],
    ]);
  });

  it("replays the stream into an empty Edgewit, as on a new data volume", async () => {
    await ingester.stop();
    // A new volume: no indices, but the consumer has acknowledged every reading.
    await store.deleteAllIndices();
    expect(await store.ensureIndices()).toBe(true);
    expect(await store.ensureIndices()).toBe(false);
    expect(rebuildReason(true, await store.legacyIndices())).not.toBeNull();

    const result = await prepareReindex(connection, config.nats, store);
    expect(result.deletedConsumer).toBe(true);
    await store.ensureIndices();
    await startIngester();
    await waitForCount(14);
  });
});
