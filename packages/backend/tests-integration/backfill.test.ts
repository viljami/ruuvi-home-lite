import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mqtt from "mqtt";
import type { NatsConnection } from "@nats-io/transport-node";
import { jetstreamManager } from "@nats-io/jetstream";
import { loadPipelineConfig } from "../src/config.js";
import { EdgewitClient } from "../src/edgewit/client.js";
import { EdgewitStore } from "../src/edgewit/edgewit-store.js";
import { READINGS_SCHEMA_VERSION } from "../src/edgewit/readings-index.js";
import { NatsIngester } from "../src/ingest/nats-ingester.js";
import { connectNats } from "../src/nats-connection.js";
import { prepareReindex } from "../src/reindex.js";
import { Backfiller } from "../src/backfill/backfiller.js";
import {
  StreamReader,
  openBackfillState,
} from "../src/backfill/nats-backfill.js";
import { gatewayPayload } from "../tests/fixtures/gateway.js";

// An update that gives stored readings new values: readings stored the way
// an earlier version stored them are brought up to date from the stream,
// while new readings keep arriving. Nothing is lost and nothing is doubled.
// Needs what pipeline.test.ts needs; the files run one after the other.

const env = process.env;
const run = env.MQTT_URL && env.EDGEWIT_URL ? describe : describe.skip;
const GATEWAY = "A1:B2:C3:D4:E5:F6";
const TAG_A = "c1:2b:3c:4d:5e:6f";
const TAG_B = "d1:2b:3c:4d:5e:6f";
const NEW_FIELDS = [
  "rssi",
  "gatewayMac",
  "source",
  "dewPoint",
  "absoluteHumidity",
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

run("background update of stored readings", () => {
  const config = loadPipelineConfig({
    ...env,
    EDGEWIT_READINGS_INDEX: `it-backfill-${Date.now()}`,
    EDGEWIT_HOURLY_INDEX: `it-backfill-hourly-${Date.now()}`,
  });
  const { readingsIndex } = config.edgewit;
  const client = new EdgewitClient(config.edgewit);
  const store = new EdgewitStore(client, config.edgewit);
  let connection: NatsConnection;
  let gateway: mqtt.MqttClient;
  let ingester: NatsIngester;
  const now = Math.floor(Date.now() / 1000);

  const publish = (tag: string, ts: number) =>
    gateway.publishAsync(
      `ruuvi/${GATEWAY}/${tag.toUpperCase()}`,
      Buffer.from(gatewayPayload(ts)),
      { qos: 1 },
    );

  const documents = async (): Promise<Record<string, unknown>[]> =>
    (
      await client.expect("POST", `/${readingsIndex}/_search`, {
        size: 200,
        query: { match_all: {} },
      })
    ).body.hits.hits;

  const waitFor = async (check: () => Promise<boolean>, what: string) => {
    for (let i = 0; i < 150; i++) {
      if (await check()) return;
      await sleep(200);
    }
    throw new Error(`timed out waiting for ${what}`);
  };

  const withNewFields = async () =>
    (await documents()).filter((hit: any) =>
      NEW_FIELDS.every((field) => field in hit._source),
    ).length;

  beforeAll(async () => {
    connection = await connectNats(config.nats, "it-backfill");
    await (
      await jetstreamManager(connection)
    ).streams
      .delete(config.nats.stream)
      .catch(() => false);
    // A first start: no stream yet, and nothing to rebuild from.
    expect(await prepareReindex(connection, config.nats, store)).toMatchObject({
      streamMessages: 0,
      deletedConsumer: false,
    });
    await store.ensureIndices();
    gateway = await mqtt.connectAsync(env.MQTT_URL!, {
      username: env.MQTT_USER!,
      password: env.MQTT_PASS!,
      clientId: "it-backfill-gateway",
      clean: true,
    });
    ingester = new NatsIngester(connection, config, store);
    await ingester.start();
  });

  afterAll(async () => {
    await ingester?.stop();
    await gateway?.endAsync();
    await (
      await openBackfillState(connection)
    ).write({
      version: READINGS_SCHEMA_VERSION,
    });
    await connection?.close();
    await store.deleteAllIndices();
  });

  it("gives older readings the new values while ingest carries on", async () => {
    for (let i = 0; i < 30; i++) {
      await publish(TAG_A, now - 60 + i);
    }
    await waitFor(async () => (await documents()).length === 30, "ingest");

    // Store them again the way an earlier version did: without the values.
    const old = (await documents()).flatMap((hit: any) => {
      const source = { ...hit._source };
      NEW_FIELDS.forEach((field) => delete source[field]);
      return [{ index: { _index: readingsIndex, _id: hit._id } }, source];
    });
    await client.expect(
      "POST",
      "/_bulk",
      `${old.map((line) => JSON.stringify(line)).join("\n")}\n`,
    );
    await waitFor(async () => (await withNewFields()) === 0, "the old shape");

    const states = await openBackfillState(connection);
    await states.write({ version: 1 });
    let done = false;
    const backfill = new Backfiller(
      new StreamReader(connection, config.nats.stream),
      store,
      states,
      {
        version: READINGS_SCHEMA_VERSION,
        oldestKept: () => 0,
        idle: () => ingester.caughtUp(),
        onDone: () => (done = true),
        batchSize: 5,
        pauseMs: 50,
      },
    );
    expect(await backfill.start(false)).toBe(true);
    expect(backfill.status).toMatchObject({ state: "running", target: 30 });

    // New readings arrive meanwhile.
    for (let i = 0; i < 10; i++) {
      await publish(TAG_B, now - 20 + i);
    }
    await waitFor(async () => done, "the backfill");
    await waitFor(
      async () => (await documents()).length === 40,
      "all readings",
    );

    expect(await withNewFields()).toBe(40);
    const sample: any = (await documents()).find(
      (hit: any) => hit._source.sensorMac === TAG_A,
    );
    expect(sample._source).toMatchObject({
      rssi: -73,
      gatewayMac: GATEWAY.toLowerCase(),
      source: "gateway",
    });
    expect(backfill.status).toMatchObject({ state: "done", updated: 30 });
    expect(ingester.stats).toMatchObject({ stored: 40, duplicates: 0 });
    expect(await states.read()).toEqual({ version: READINGS_SCHEMA_VERSION });

    // The next start has nothing to do.
    expect(await backfill.start(false)).toBe(false);
    await backfill.stop();
  });
});
