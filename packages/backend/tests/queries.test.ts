import { describe, expect, it } from "vitest";
import {
  aggregatedQuery,
  parseAggregated,
  parseKnownSensors,
  newestReadingQuery,
  parseNewestReading,
} from "../src/edgewit/queries.js";

describe("aggregatedQuery", () => {
  it.each([
    ["hour", "now-1h", { fixed_interval: "60s" }],
    ["day", "now-24h", { fixed_interval: "900s" }],
  ] as const)("%s covers %s", (range, gte, interval) => {
    const query: any = aggregatedQuery(range);
    expect(query.query.range.timestamp.gte).toBe(gte);
    expect(query.aggs.sensors.aggs.buckets.date_histogram).toEqual({
      field: "timestamp",
      ...interval,
    });
  });
});

describe("aggregatedQuery since", () => {
  it("limits to buckets from an epoch second for incremental updates", () => {
    const query: any = aggregatedQuery("day", 1797379200);
    expect(query.query.range.timestamp.gte).toBe(1797379200);
  });
});

describe("parseAggregated", () => {
  // Trimmed from a real Edgewit response to aggregatedQuery("day").
  const body = {
    aggregations: {
      sensors: {
        buckets: [
          {
            key: "bb",
            doc_count: 1,
            buckets: {
              buckets: [
                {
                  key: 1797343200000,
                  doc_count: 1,
                  avgTemperature: { value: 20.123 },
                  minTemperature: { value: 20 },
                  maxTemperature: { value: 20.5 },
                  avgHumidity: { value: null },
                  minHumidity: { value: null },
                  maxHumidity: { value: null },
                },
              ],
            },
          },
          {
            key: "aa",
            doc_count: 2,
            buckets: {
              buckets: [
                { key: 1797339600000, doc_count: 0 },
                {
                  key: 1797343200000,
                  doc_count: 2,
                  avgTemperature: { value: 21.5 },
                  minTemperature: { value: 21 },
                  maxTemperature: { value: 22 },
                  avgHumidity: { value: 40.555 },
                  minHumidity: { value: 40 },
                  maxHumidity: { value: 41 },
                },
              ],
            },
          },
        ],
      },
    },
  };

  it("returns rows in seconds, sorted by time then sensor, without empty buckets", () => {
    expect(parseAggregated(body)).toEqual([
      {
        sensorMac: "aa",
        timestamp: 1797343200,
        avgTemperature: 21.5,
        minTemperature: 21,
        maxTemperature: 22,
        avgHumidity: 40.56,
        minHumidity: 40,
        maxHumidity: 41,
        dataPoints: 2,
      },
      {
        sensorMac: "bb",
        timestamp: 1797343200,
        avgTemperature: 20.12,
        minTemperature: 20,
        maxTemperature: 20.5,
        avgHumidity: null,
        minHumidity: null,
        maxHumidity: null,
        dataPoints: 1,
      },
    ]);
  });

  it("returns nothing for an empty response", () => {
    expect(parseAggregated({})).toEqual([]);
  });
});

describe("parseNewestReading", () => {
  it("fills missing fields with null and computes the age", () => {
    const body = {
      hits: {
        hits: [
          {
            _source: {
              sensorMac: "aa",
              temperature: 21.456,
              timestamp: 100,
              humidity: 40,
            },
          },
        ],
      },
    };
    expect(parseNewestReading(body, 130)).toMatchObject({
      sensorMac: "aa",
      temperature: 21.46,
      humidity: 40,
      pressure: null,
      batteryVoltage: null,
      secondsAgo: 30,
    });
  });

  it("returns null when the sensor has no documents", () => {
    expect(parseNewestReading({ hits: { hits: [] } }, 0)).toBeNull();
  });
});

describe("latest reading per sensor", () => {
  it("lists sensors with the newest rolled-up hour, then searches from it", () => {
    const sensors = parseKnownSensors({
      aggregations: {
        sensors: {
          buckets: [
            { key: "bb", latest: { value: 1797379200000 } },
            { key: "aa", latest: { value: 1797382800000 } },
          ],
        },
      },
    });
    expect(sensors).toEqual([
      { sensorMac: "aa", since: 1797382800 },
      { sensorMac: "bb", since: 1797379200 },
    ]);
    const query: any = newestReadingQuery("aa", 1797382800);
    expect(query.query.bool.filter).toEqual([
      { term: { sensorMac: "aa" } },
      { range: { timestamp: { gte: 1797382800 } } },
    ]);
  });
});
