import { describe, expect, it, vi } from "vitest";
import { airDays, hoursBelowGood } from "@ruuvi-home/shared";
import { airHistory, registerAirMessages } from "../src/air-messages.js";
import type { MessageHandler } from "../src/web-server.js";

const MAC = "c1:00:00:00:00:07";
const rows = [
  { sensorMac: MAC, timestamp: 3600, stats: { airScore: 95 } },
  { sensorMac: MAC, timestamp: 7200, stats: { airScore: 60 } },
  { sensorMac: MAC, timestamp: 10800, stats: {} },
  { sensorMac: "c1:00:00:00:00:01", timestamp: 3600, stats: { airScore: 5 } },
];
const source = { getAggregatedHistoricalData: vi.fn(async () => rows) };

describe("air history", () => {
  it("is one sensor's hourly scores for the week", async () => {
    expect(await airHistory(source, MAC)).toEqual({
      type: "airHistory",
      sensorMac: MAC,
      bucketSeconds: 3600,
      points: [
        { timestamp: 3600, score: 95 },
        { timestamp: 7200, score: 60 },
      ],
    });
    expect(source.getAggregatedHistoricalData).toHaveBeenCalledWith("week");
  });

  it.each([
    ["an upper-case address", MAC.toUpperCase(), 1],
    ["no address", undefined, 0],
    ["something that is not an address", "x' OR 1=1", 0],
  ])("answers %s as it should", async (_name, sensorMac, replies) => {
    const handlers = new Map<string, MessageHandler>();
    registerAirMessages(
      { addHandler: (type, h) => handlers.set(type, h), broadcast: vi.fn() },
      source,
    );
    const reply = vi.fn();
    await handlers.get("getAirHistory")!({ sensorMac }, reply);
    expect(reply).toHaveBeenCalledTimes(replies);
  });
});

describe("time in each grade per day", () => {
  const day = (timestamp: number) => Math.floor(timestamp / 86400) * 86400;
  const points = [
    { timestamp: 0, score: 95 },
    { timestamp: 3600, score: 85 },
    { timestamp: 7200, score: 60 },
    { timestamp: 86400, score: 5 },
    { timestamp: 90000, score: NaN },
  ];

  it("adds up the hours of each day, oldest first", () => {
    const days = airDays(points, 3600, day);
    expect(days).toHaveLength(2);
    expect(days[0]).toMatchObject({
      dayStart: 0,
      measured: 3,
      worst: "fair",
      hours: { excellent: 1, good: 1, fair: 1, poor: 0, "very-poor": 0 },
    });
    expect(days[1]).toMatchObject({ dayStart: 86400, worst: "very-poor" });
    expect(days.map(hoursBelowGood)).toEqual([1, 1]);
  });

  it("has no days without scores", () => {
    expect(airDays([], 3600, day)).toEqual([]);
  });
});
