import { describe, expect, it, vi } from "vitest";
import {
  HEATING_CACHE_MS,
  buildHeatingReport,
  outdoorSensor,
  registerHeatingMessages,
  type HeatingSource,
} from "../src/heating/heating-messages.js";
import type { MessageHandler } from "../src/web-server.js";

const NOW = 40 * 86_400;
const OUT = "c1:00:00:00:00:01";
const ROOM = "c1:00:00:00:00:02";

const row = (
  sensorMac: string,
  timestamp: number,
  avgTemperature: number,
  co2?: number,
) => ({
  sensorMac,
  timestamp,
  avgTemperature,
  avgHumidity: 40,
  ...(co2 === undefined ? {} : { air: { co2 } }),
});

function source(): HeatingSource & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    getAggregatedHistoricalData: async (range) => {
      asked.push(range);
      if (range === "day") {
        // CO2 falling for an hour and a half, given newest first.
        return [6, 5, 4, 3, 2, 1, 0].map((i) =>
          row(ROOM, NOW - 86_400 + i * 900, 21, 420 + 800 * Math.exp(-i / 4)),
        );
      }
      const step = range === "week" ? 3600 : 21_600;
      const count = range === "week" ? 168 : 120;
      return Array.from({ length: count }, (_, i) => [
        row(OUT, NOW - (count - i) * step, -5),
        row(ROOM, NOW - (count - i) * step, 21),
      ]).flat();
    },
  };
}

describe("outdoorSensor", () => {
  it.each([
    ["no sensor is tagged outdoor", new Map([[ROOM, ["bedroom"]]]), null],
    [
      "one is",
      new Map([
        [ROOM, []],
        [OUT, ["outdoor"]],
      ]),
      OUT,
    ],
    [
      "several are: the first by address",
      new Map([
        [ROOM, ["outdoor"]],
        [OUT, ["outdoor"]],
      ]),
      OUT,
    ],
  ])("when %s", (_name, tags, expected) => {
    expect(outdoorSensor(tags)).toBe(expected);
  });
});

describe("buildHeatingReport", () => {
  it("has nothing to say until a sensor is tagged outdoor", async () => {
    const readings = source();
    expect(await buildHeatingReport(readings, new Map(), NOW)).toBeNull();
    expect(readings.asked).toEqual([]);
  });

  it("works the report out from a month, a week and a day of readings", async () => {
    const readings = source();
    const report = await buildHeatingReport(
      readings,
      new Map([[OUT, ["outdoor"]]]),
      NOW,
    );
    expect(readings.asked.sort()).toEqual(["day", "month", "week"]);
    expect(report).toMatchObject({
      outdoorMac: OUT,
      outdoorNow: -5,
      rooms: [{ sensorMac: ROOM, average: 21 }],
      ventilation: [{ sensorMac: ROOM, airChanges: 1, stretches: 1 }],
    });
  });
});

describe("heating messages", () => {
  function setup(tags = new Map([[OUT, ["outdoor"]]])) {
    const handlers = new Map<string, MessageHandler>();
    const readings = source();
    let now = 1_000_000;
    registerHeatingMessages(
      { addHandler: (type, handler) => handlers.set(type, handler) },
      readings,
      async () => tags,
      () => now,
    );
    const ask = async () => {
      const replies: any[] = [];
      await handlers.get("getHeating")!({}, (m) => replies.push(m));
      return replies;
    };
    return { ask, readings, tags, later: (ms: number) => (now += ms) };
  }

  it("answers with the report", async () => {
    const [reply] = await setup().ask();
    expect(reply).toMatchObject({ type: "heating", data: { outdoorMac: OUT } });
  });

  it("answers with nothing while no sensor is outdoors", async () => {
    expect(await setup(new Map()).ask()).toEqual([
      { type: "heating", data: null },
    ]);
  });

  it("asks Edgewit again only after a while, or when the outdoor sensor changes", async () => {
    const { ask, readings, tags, later } = setup();
    await ask();
    await ask();
    expect(readings.asked).toHaveLength(3);
    later(HEATING_CACHE_MS + 1);
    await ask();
    expect(readings.asked).toHaveLength(6);
    tags.delete(OUT);
    tags.set(ROOM, ["outdoor"]);
    await ask();
    expect(readings.asked).toHaveLength(9);
  });

  it("says so when the report cannot be worked out", async () => {
    const handlers = new Map<string, MessageHandler>();
    vi.spyOn(console, "error").mockImplementation(() => {});
    registerHeatingMessages(
      { addHandler: (type, handler) => handlers.set(type, handler) },
      {
        getAggregatedHistoricalData: async () =>
          Promise.reject(new Error("down")),
      },
      async () => new Map([[OUT, ["outdoor"]]]),
    );
    const replies: object[] = [];
    await handlers.get("getHeating")!({}, (m) => replies.push(m));
    expect(replies).toEqual([{ type: "error", message: expect.any(String) }]);
  });
});
