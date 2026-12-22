import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mqtt from "mqtt";
import type { NatsConnection } from "@nats-io/transport-node";
import {
  StorageType,
  jetstream,
  jetstreamManager,
} from "@nats-io/jetstream";
import { loadPipelineConfig } from "../src/config.js";
import { EdgewitClient } from "../src/edgewit/client.js";
import { EdgewitStore } from "../src/edgewit/edgewit-store.js";
import { NatsIngester } from "../src/ingest/nats-ingester.js";
import { connectNats } from "../src/nats-connection.js";
import { serveCoverage } from "../src/coverage-service.js";
import { slotStart, type SlotRange } from "../src/coverage.js";
import { CloudImporter } from "../src/cloud/cloud-importer.js";
import { MemoryState } from "../src/cloud/import-state.js";
import {
  CLOUD_INBOX,
  askCoverage,
  publishReadings,
} from "../src/cloud/stream-port.js";
import { RUUVI_BLE_DATA, gatewayPayload } from "../tests/fixtures/gateway.js";

// The Ruuvi Cloud importer against a real NATS (its user's permissions) and a
// real Edgewit (which slots have readings), with a made-up cloud. Uses the
// stream `RUUVI` as pipeline.test.ts does; the files run one after the other.
// Needs what pipeline.test.ts needs, and NATS_CLOUD_PASS.

const env = process.env;
const TAG = "c1:2b:3c:4d:5e:6f";
const TAG_SUBJECT = "ruuvi.cloud.C1:2B:3C:4D:5E:6F";
const DAY = 86_400;
const config = loadPipelineConfig({
  ...env,
  EDGEWIT_READINGS_INDEX: `it-cloud-${Date.now()}`,
  EDGEWIT_HOURLY_INDEX: `it-cloud-hourly-${Date.now()}`,
});
const connectCloud = () =>
  connectNats(
    { ...config.nats, user: "cloud", pass: env.NATS_CLOUD_PASS! },
    "it-cloud",
    CLOUD_INBOX,
  );
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const withNats = env.MQTT_URL && env.NATS_CLOUD_PASS ? describe : describe.skip;
withNats("the importer's NATS user", () => {
  let backend: NatsConnection;
  let cloud: NatsConnection;

  beforeAll(async () => {
    backend = await connectNats(config.nats, "it-backend");
    cloud = await connectCloud();
    const jsm = await jetstreamManager(backend);
    await jsm.streams.delete(config.nats.stream).catch(() => false);
    await jsm.streams.add({
      name: config.nats.stream,
      subjects: ["ruuvi.>"],
      storage: StorageType.Memory,
    });
  });
  afterAll(async () => {
    await cloud?.close();
    await backend?.close();
  });

  const stored = async () =>
    (await (await jetstreamManager(backend)).streams.info(config.nats.stream))
      .state.messages;

  it("publishes cloud readings, once each", async () => {
    const reading = { subject: TAG_SUBJECT, id: "one", payload: "{}" };
    await publishReadings(cloud, [reading, { ...reading, id: "two" }]);
    await publishReadings(cloud, [reading]);
    expect(await stored()).toBe(2);
  });

  it.each([
    ["a gateway reading", "ruuvi.A1:B2:C3:D4:E5:F6.C1:2B:3C:4D:5E:6F"],
    ["a stream change", "$JS.API.STREAM.DELETE.RUUVI"],
    ["a sensor name", "$KV.ruuvi_sensor_names.a"],
  ])("cannot publish %s", async (_name, subject) => {
    const before = await stored();
    cloud.publish(subject, "{}");
    await cloud.flush().catch(() => {});
    await sleep(200);
    expect(await stored()).toBe(before);
  });

  it("leaves the app unable to publish readings", async () => {
    const before = await stored();
    await expect(
      jetstream(backend).publish(TAG_SUBJECT, "{}", { timeout: 1000 }),
    ).rejects.toThrow();
    expect(await stored()).toBe(before);
  });

  it("keeps the gateway out of cloud readings, and the cloud user off MQTT", async () => {
    const before = await stored();
    const gateway = await mqtt.connectAsync(env.MQTT_URL!, {
      username: env.MQTT_USER!,
      password: env.MQTT_PASS!,
      clientId: "it-cloud-gateway",
      reconnectPeriod: 0,
    });
    gateway.on("error", () => {});
    await gateway.publishAsync("ruuvi/cloud/C1:2B:3C:4D:5E:6F", "{}", { qos: 0 });
    await gateway.publishAsync("ruuvi/gw/C1:2B:3C:4D:5E:6F", "{}", { qos: 0 });
    await sleep(300);
    expect(await stored()).toBe(before + 1);
    gateway.end(true);

    await expect(
      mqtt.connectAsync(
        env.MQTT_URL!,
        {
          username: "cloud",
          password: env.NATS_CLOUD_PASS!,
          reconnectPeriod: 0,
          connectTimeout: 2000,
        },
        false,
      ),
    ).rejects.toThrow();
  });

  it("lets the app purge cloud readings alone, as cli/cloud-purge does", async () => {
    const { purged } = await (
      await jetstreamManager(backend)
    ).streams.purge(config.nats.stream, { filter: "ruuvi.cloud.*" });
    expect(purged).toBe(2);
    expect(await stored()).toBe(1); // the gateway's
  });

  it("asks the app for coverage, waiting until it has caught up", async () => {
    let asked = 0;
    const covered: Record<string, SlotRange[]> = { [TAG]: [[0, 900]] };
    serveCoverage(
      backend,
      { coveredSlots: async () => covered },
      () => ++asked > 1,
    );
    await backend.flush();
    const request = { from: 0, to: 900, sensors: [TAG] };
    expect(await askCoverage(cloud, request, 50)).toEqual(covered);
    expect(asked).toBe(2);
  });
});

const withEdgewit = env.EDGEWIT_URL && env.NATS_CLOUD_PASS ? describe : describe.skip;
withEdgewit("importing Ruuvi Cloud history", () => {
  const client = new EdgewitClient(config.edgewit);
  const store = new EdgewitStore(client, config.edgewit);
  let backend: NatsConnection;
  let cloud: NatsConnection;
  let ingester: NatsIngester;

  beforeAll(async () => {
    backend = await connectNats(config.nats, "it-backend");
    cloud = await connectCloud();
    await (await jetstreamManager(backend)).streams
      .delete(config.nats.stream)
      .catch(() => false);
    await store.ensureIndices();
    ingester = new NatsIngester(backend, config, store);
    await ingester.start();
    serveCoverage(backend, store, () => ingester.caughtUp());
  });
  afterAll(async () => {
    await ingester?.stop();
    await cloud?.close();
    await backend?.close();
    await store.deleteAllIndices();
  });

  const count = async () => {
    await client.send("POST", `/${config.edgewit.readingsIndex}/_refresh`);
    const response = await client.expect(
      "POST",
      `/${config.edgewit.readingsIndex}/_count`,
    );
    return response.body.count as number;
  };
  const waitForCount = async (expected: number) => {
    for (let i = 0; i < 100 && (await count()) !== expected; i++) {
      await sleep(200);
    }
    expect(await count()).toBe(expected);
  };

  it("fills only the gaps, at the time of measurement, and once", async () => {
    // The gateway heard the tag in one slot, two days ago.
    const now = Math.floor(Date.now() / 1000);
    const heard = slotStart(now - 2 * DAY);
    const gateway = await mqtt.connectAsync(env.MQTT_URL!, {
      username: env.MQTT_USER!,
      password: env.MQTT_PASS!,
      clientId: "it-cloud-history",
    });
    await gateway.publishAsync(
      "ruuvi/A1:B2:C3:D4:E5:F6/C1:2B:3C:4D:5E:6F",
      Buffer.from(gatewayPayload(heard + 30)),
      { qos: 1 },
    );
    await gateway.endAsync();
    await waitForCount(1);

    // The cloud has that slot too, the ones around it, and 40 days ago.
    const history = [heard - 900, heard, heard + 900, slotStart(now - 40 * DAY)]
      .map((slot) => slot + 60)
      .sort((a, b) => a - b);
    const importer = () =>
      new CloudImporter(
        {
          cloud: {
            sensors: async () => [TAG],
            historyDays: async () => 60,
            history: async (_mac, from, to) => ({
              maxHistoryDays: 60,
              measurements: history
                .filter((t) => t >= from! && t < to!)
                .map((timestamp) => ({ timestamp, data: RUUVI_BLE_DATA })),
            }),
          },
          coverage: (request) => askCoverage(cloud, request, 200),
          publish: (readings) => publishReadings(cloud, readings),
          state: new MemoryState(),
        },
        { retentionDays: 1095, sensors: [] },
      );
    expect((await importer().run()).published).toBe(3);
    await waitForCount(4);
    expect((await store.coveredSlots({
      from: heard - 1800,
      to: heard + 1800,
      sensors: [TAG],
    }))[TAG]).toEqual([[heard - 900, heard + 1800]]);

    // Again from nothing remembered: there are no gaps left to fill.
    expect((await importer().run()).published).toBe(0);
    expect(await count()).toBe(4);
  });
});
