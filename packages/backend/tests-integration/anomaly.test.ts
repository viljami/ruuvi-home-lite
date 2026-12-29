import { afterAll, describe, expect, it } from "vitest";
import type { HomeEvent, ExtendedSensorReading } from "@ruuvi-home/shared";
import { AnomalyService } from "../src/anomaly/anomaly-service.js";
import {
  DetectorKeeper,
  type DetectorState,
} from "../src/anomaly/detectors.js";
import { loadPipelineConfig } from "../src/config.js";
import { EdgewitClient } from "../src/edgewit/client.js";
import { EdgewitStore } from "../src/edgewit/edgewit-store.js";

// The anomaly detectors on a real Edgewit: they are made once, look at the
// past, and a sensor's one odd evening becomes an event. Needs EDGEWIT_URL
// and EDGEWIT_PASSWORD.

const env = process.env;
const run = env.EDGEWIT_URL ? describe : describe.skip;
const API = "/_plugins/_anomaly_detection/detectors";
const MAC = "c1:00:00:00:00:04";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

run("anomaly detection in Edgewit", () => {
  const suffix = Date.now();
  const config = loadPipelineConfig({
    ...env,
    EDGEWIT_READINGS_INDEX: `it-anomaly-${suffix}`,
    EDGEWIT_HOURLY_INDEX: `it-anomaly-hourly-${suffix}`,
  });
  const { readingsIndex } = config.edgewit;
  const eventsIndex = `it-anomaly-events-${suffix}`;
  const client = new EdgewitClient(config.edgewit);
  const store = new EdgewitStore(client, config.edgewit);
  let state: DetectorState | null = null;
  const detectorState = {
    read: async () => state,
    write: async (next: DetectorState) => {
      state = next;
    },
  };
  let events: HomeEvent[] = [];
  const eventStore = {
    read: async () => events,
    write: async (next: HomeEvent[]) => {
      events = next;
    },
  };

  afterAll(async () => {
    for (const { id } of Object.values(state ?? {})) {
      await client.send("POST", `${API}/${id}/_stop`);
      await client.send("DELETE", `${API}/${id}`);
    }
    await store.deleteRollups();
    await client.send("DELETE", `/${readingsIndex}`);
    await client.send("DELETE", `/${eventsIndex}`);
  });

  it("makes the detectors once and finds a sensor's odd evening", async () => {
    await store.ensureIndices();
    // Four calm days of a room, one reading every five minutes, and one
    // evening when it gets very hot.
    const now = Math.floor(Date.now() / 1000);
    const hot = now - 86_400;
    const readings: ExtendedSensorReading[] = [];
    for (let t = now - 4 * 86_400; t < now; t += 300) {
      const heated = Math.abs(t - hot) < 3600;
      readings.push({
        sensorMac: MAC,
        timestamp: t,
        temperature: (heated ? 70 : 21) + Math.sin(t / 7000) * 0.3,
        humidity: (heated ? 55 : 35) + Math.cos(t / 5000),
        measurementSequence: Math.floor(t / 300) % 65_000,
      });
    }
    for (let i = 0; i < readings.length; i += 500) {
      await store.writeReadings(readings.slice(i, i + 500));
    }
    await client.expect("POST", `/${readingsIndex}/_refresh`);

    const keeper = new DetectorKeeper(client, detectorState, readingsIndex);
    const ids = await keeper.ensure();
    expect(ids.climate).toEqual(expect.any(String));
    // A second start of the app finds them and makes nothing.
    expect(await keeper.ensure()).toEqual(ids);

    const created: HomeEvent[] = [];
    const service = new AnomalyService(client, keeper, eventStore, {
      readingsIndex,
      eventsIndex,
      idle: () => true,
      onChange: (_all, fresh) => created.push(...fresh),
    });
    // The detector's results arrive piece by piece: the event grows until
    // it holds the heat.
    const heatOf = (e: HomeEvent) =>
      e.values.find((v) => v.name === "temperature")?.value ?? 0;
    const near = () =>
      events
        .filter((e) => Math.abs(e.start - hot) < 3 * 3600)
        .sort((a, b) => heatOf(b) - heatOf(a))[0];
    const heat = () => {
      const event = near();
      return event ? heatOf(event) : 0;
    };
    for (let i = 0; i < 40 && heat() < 40; i++) {
      await sleep(2000);
      await service.refresh();
    }
    const event = near();
    expect(event).toMatchObject({
      kind: "climate",
      sensorMac: MAC,
      status: "open",
    });
    const temperature = event!.values.find((v) => v.name === "temperature")!;
    expect(temperature.value).toBeGreaterThan(40);
    expect(temperature.usual).toBeGreaterThan(15);
    expect(temperature.usual).toBeLessThan(30);
    expect(created.map((e) => e.id)).toContain(event!.id);

    // Edgewit has a copy to search.
    await client.expect("POST", `/${eventsIndex}/_refresh`);
    const copy = await client.expect(
      "GET",
      `/${eventsIndex}/_doc/${event!.id}`,
    );
    expect(copy.body._source.sensorMac).toBe(MAC);
  }, 120_000);
});
