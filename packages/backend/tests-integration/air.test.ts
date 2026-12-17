import { afterAll, describe, expect, it } from "vitest";
import { loadPipelineConfig } from "../src/config.js";
import { EdgewitClient } from "../src/edgewit/client.js";
import { EdgewitStore } from "../src/edgewit/edgewit-store.js";
import { parseGatewayMessage } from "../src/gateway-message.js";
import {
  AIR_E1_PACKET,
  MQTT_TOPIC,
  gatewayPayload,
} from "../tests/fixtures/gateway.js";

// A readings index from a version before Ruuvi Air support gets the new
// fields, and then stores an Air reading. Needs EDGEWIT_URL and
// EDGEWIT_TOKEN.

const env = process.env;
const run = env.EDGEWIT_URL ? describe : describe.skip;

run("Ruuvi Air readings in Edgewit", () => {
  const suffix = Date.now();
  const config = loadPipelineConfig({
    ...env,
    EDGEWIT_READINGS_INDEX: `it-air-${suffix}`,
    EDGEWIT_HOURLY_INDEX: `it-air-hourly-${suffix}`,
  });
  const { readingsIndex } = config.edgewit;
  const client = new EdgewitClient(config.edgewit);
  const store = new EdgewitStore(client, config.edgewit);

  afterAll(async () => {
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
});
