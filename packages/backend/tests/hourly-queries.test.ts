import { describe, expect, it } from "vitest";
import {
  hourSpans,
  hourStart,
  hourlyAggregatedQuery,
  hourlyBulkBody,
  parseHourCounts,
  parseHourlyAggregated,
  parseRollupSource,
  staleHours,
} from "../src/rollup/hourly-queries.js";

const H = 3600;
const T = 1797379200; // 2026-12-16T00:00:00Z, an hour start

describe("hour spans", () => {
  it("starts hours on the hour", () => {
    expect(hourStart(T + 59 * 60 + 59)).toBe(T);
  });

  it("joins consecutive hours, splits gaps and caps the span length", () => {
    expect(hourSpans([T + 2 * H, T, T + H, T + 5 * H, T])).toEqual([
      { from: T, to: T + 3 * H },
      { from: T + 5 * H, to: T + 6 * H },
    ]);
    expect(hourSpans([T, T + H, T + 2 * H], 2)).toEqual([
      { from: T, to: T + 2 * H },
      { from: T + 2 * H, to: T + 3 * H },
    ]);
  });
});

describe("rolling up readings", () => {
  const source = {
    aggregations: {
      sensors: {
        buckets: [
          {
            key: "aa",
            hours: {
              buckets: [
                {
                  key: T * 1000,
                  doc_count: 3,
                  temperature: { count: 3, sum: 63, min: 20, max: 22 },
                  humidity: { count: 2, sum: 90, min: 40, max: 50 },
                },
                { key: (T + H) * 1000, doc_count: 0 },
                {
                  key: (T + 2 * H) * 1000,
                  doc_count: 1,
                  temperature: { count: 1, sum: 5, min: 5, max: 5 },
                  humidity: { count: 0, sum: 0, min: null, max: null },
                },
              ],
            },
          },
        ],
      },
    },
  };

  it("makes one document per sensor-hour with readings", () => {
    const docs = parseRollupSource(source);
    expect(docs).toEqual([
      {
        sensorMac: "aa",
        timestamp: T,
        count: 3,
        temperatureSum: 63,
        temperatureMin: 20,
        temperatureMax: 22,
        humidityCount: 2,
        humiditySum: 90,
        humidityMin: 40,
        humidityMax: 50,
      },
      {
        sensorMac: "aa",
        timestamp: T + 2 * H,
        count: 1,
        temperatureSum: 5,
        temperatureMin: 5,
        temperatureMax: 5,
        humidityCount: 0,
        humiditySum: null,
        humidityMin: null,
        humidityMax: null,
      },
    ]);
  });

  it("overwrites each sensor-hour in its monthly index, without nulls", () => {
    const lines = hourlyBulkBody("h", parseRollupSource(source))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines[0]).toEqual({ index: { _index: "h-2026.12", _id: `aa-${T}` } });
    expect(lines[3]).not.toHaveProperty("humiditySum");
  });
});

describe("long views from rollups", () => {
  it("buckets by the view's width", () => {
    const query: any = hourlyAggregatedQuery("year");
    expect(query.query.range.timestamp.gte).toBe("now-8760h");
    expect(query.aggs.sensors.aggs.buckets.date_histogram.fixed_interval).toBe(
      "86400s",
    );
    expect((hourlyAggregatedQuery("week", T) as any).query.range.timestamp.gte).toBe(T);
  });

  it("weights averages by the readings in each hour", () => {
    const rows = parseHourlyAggregated({
      aggregations: {
        sensors: {
          buckets: [
            {
              key: "aa",
              buckets: {
                buckets: [
                  {
                    key: T * 1000,
                    count: { value: 4 },
                    temperatureSum: { value: 68 }, // 3 × 21 + 1 × 5
                    minTemperature: { value: 5 },
                    maxTemperature: { value: 22 },
                    humidityCount: { value: 0 },
                    humiditySum: { value: 0 },
                    minHumidity: { value: null },
                    maxHumidity: { value: null },
                  },
                  { key: (T + H) * 1000, count: { value: 0 } },
                ],
              },
            },
          ],
        },
      },
    });
    expect(rows).toEqual([
      {
        sensorMac: "aa",
        timestamp: T,
        avgTemperature: 17,
        minTemperature: 5,
        maxTemperature: 22,
        avgHumidity: null,
        minHumidity: null,
        maxHumidity: null,
        dataPoints: 4,
      },
    ]);
  });
});

describe("finding stale hours", () => {
  it("compares raw and rolled-up counts hour by hour", () => {
    const raw = parseHourCounts(
      {
        aggregations: {
          hours: {
            buckets: [
              { key: T * 1000, doc_count: 5 },
              { key: (T + H) * 1000, doc_count: 7 },
              { key: (T + 2 * H) * 1000, doc_count: 0 },
            ],
          },
        },
      },
      false,
    );
    const rolledUp = parseHourCounts(
      {
        aggregations: {
          hours: {
            buckets: [
              { key: T * 1000, doc_count: 2, count: { value: 5 } },
              { key: (T + H) * 1000, doc_count: 2, count: { value: 6 } },
            ],
          },
        },
      },
      true,
    );
    expect(staleHours(raw, rolledUp)).toEqual([T + H]);
  });
});
