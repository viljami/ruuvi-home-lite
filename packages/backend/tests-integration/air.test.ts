import { afterAll, describe, expect, it } from "vitest";
import { loadPipelineConfig } from "../src/config.js";
import { EdgewitClient } from "../src/edgewit/client.js";
import { EdgewitStore } from "../src/edgewit/edgewit-store.js";
import { parseGatewayMessage } from "../src/gateway-message.js";
import { HOUR, rollupJobBody } from "../src/rollup/rollup-job.js";
import {
  AIR_E1_PACKET,
  MQTT_TOPIC,
  gatewayPayload,
} from "../tests/fixtures/gateway.js";

// A readings index from a version before Ruuvi Air support gets the new
// fields, and then stores an Air reading. Needs EDGEWIT_URL and
// EDGEWIT_PASSWORD.

const env = process.env;
const run = env.EDGEWIT_URL ? describe : describe.skip;

run("Ruuvi Air readings in Edgewit", () => {
  const suffix = Date.now();
  const config = loadPipelineConfig({
    ...env,
    EDGEWIT_READINGS_INDEX: `it-air-${suffix}`,
    EDGEWIT_HOURLY_INDEX: `it-air-hourly-${suffix}`,
  });
  const { readingsIndex, hourlyIndex } = config.edgewit;
  const client = new EdgewitClient(config.edgewit);
  // No delay: the job rolls up each hour as soon as it has ended.
  const store = new EdgewitStore(client, {
    ...config.edgewit,
    rollupDelaySeconds: 0,
  });
  const jobPath = `/_plugins/_rollup/jobs/${hourlyIndex}`;

  afterAll(async () => {
    await store.deleteRollups();
    await client.send("DELETE", `/${readingsIndex}`);
  });

  it("adds the air fields to an older index and stores an Air reading", async () => {
    // The index as 2.0 of this app created it: RuuviTag fields only.
    await client.expect("PUT", `/${readingsIndex}`, {
      settings: { "index.timestamp_field": "timestamp" },
      mappings: {
        dynamic: "strict",
        properties: {
          sensorMac: { type: "keyword" },
          timestamp: { type: "date", format: "epoch_second" },
          temperature: { type: "float" },
        },
      },
    });
    await store.ensureIndices();
    await store.ensureIndices(); // a restart: the fields are there already

    const mapping = await client.expect("GET", `/${readingsIndex}/_mapping`);
    expect(mapping.body[readingsIndex].mappings.properties).toMatchObject({
      co2: { type: "integer" },
      pm25: { type: "float" },
      calibrating: { type: "boolean" },
    });

    const now = Math.floor(Date.now() / 1000);
    const parsed = parseGatewayMessage(
      MQTT_TOPIC,
      gatewayPayload(now, AIR_E1_PACKET),
      now,
    );
    if (!parsed.ok) throw new Error(parsed.reason);
    const [result] = await store.writeReadings([parsed.reading]);
    expect(result?.outcome).toBe("stored");

    await client.expect("POST", `/${readingsIndex}/_refresh`);
    const latest = await store.getLatestSensorReadings();
    expect(latest).toMatchObject([
      {
        sensorMac: parsed.reading.sensorMac,
        temperature: 29.5,
        co2: 201,
        pm1: 10.1,
        pm25: 11.2,
        pm4: 121.3,
        pm10: 455.4,
        vocIndex: 10,
        noxIndex: 2,
        luminosity: 13027,
        calibrating: false,
      },
    ]);
  });

  it("serves a Ruuvi Air's averages from the hourly rollups", async () => {
    const now = Math.floor(Date.now() / 1000);
    const previousHour = Math.floor(now / HOUR) * HOUR - HOUR / 2;
    const parsed = parseGatewayMessage(
      MQTT_TOPIC,
      gatewayPayload(previousHour, AIR_E1_PACKET),
      now,
    );
    if (!parsed.ok) throw new Error(parsed.reason);
    await store.writeReadings([parsed.reading]);
    await client.expect("POST", `/${readingsIndex}/_refresh`);
    const mac = parsed.reading.sensorMac;
    const weekAir = async () =>
      (await store.getAggregatedHistoricalData("week")).find(
        (row) => row.sensorMac === mac && row.timestamp <= previousHour,
      )?.air;

    // A job from before the Air values: its rollups are not used.
    const older: any = rollupJobBody(readingsIndex, hourlyIndex, now, 0);
    older.rollup.metrics = older.rollup.metrics.slice(0, 2);
    await client.expect("PUT", jobPath, older);
    expect(await store.rollupState()).toMatchObject({
      exists: true,
      current: false,
    });
    expect(await weekAir()).toMatchObject({ co2: 201 });
    await store.deleteRollups();

    await store.createRollupJob();
    expect(await store.rollupState()).toMatchObject({ current: true });
    const target = Math.floor(now / HOUR) * HOUR;
    for (let i = 0; i < 150; i++) {
      const { watermark } = await store.rollupState();
      if (watermark !== null && watermark >= target) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    expect((await store.rollupState()).watermark).toBeGreaterThanOrEqual(
      target,
    );
    expect(await weekAir()).toMatchObject({
      co2: 201,
      pm25: 11.2,
      vocIndex: 10,
    });
  });
});
