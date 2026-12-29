import { describe, expect, it } from "vitest";
import {
  aggregatedQuery,
  parseAggregated,
  lastDayQuery,
  mergeRows,
  newestReadingQuery,
  parseLastDay,
  parseNewestReading,
  parseLatestReadings,
  parseNewestReadings,
  newestReadingsBody,
  parseSensorKeys,
  latestReadingsQuery,
  rolledUpSensorsQuery,
} from "../src/edgewit/queries.js";
import type { AggregatedDataRow } from "../src/sensor-store.js";

const range = (gte: number, lt?: number) => ({
  range: {
    timestamp: {
      gte,
      ...(lt === undefined ? {} : { lt }),
      format: "epoch_second",
    },
  },
});

describe("aggregatedQuery", () => {
  it.each([
    ["hour", "60s"],
    ["day", "900s"],
    ["week", "3600s"],
    ["year", "86400s"],
  ] as const)("%s draws %s buckets", (timeRange, interval) => {
    const query: any = aggregatedQuery(timeRange, 1797379200);
    expect(query.size).toBe(0);
    expect(query.aggs.sensors.aggs.buckets.date_histogram).toEqual({
      field: "timestamp",
      fixed_interval: interval,
    });
  });

  it("averages each Ruuvi Air value per bucket", () => {
    const aggs: any = (aggregatedQuery("day", 0) as any).aggs.sensors.aggs
      .buckets.aggs;
    expect(aggs.air_co2).toEqual({ avg: { field: "co2" } });
    expect(aggs.air_vocIndex).toEqual({ avg: { field: "vocIndex" } });
  });

  it("reads epoch seconds from, and up to an end when given", () => {
    // Explicit format: a rollup index maps timestamp as a plain date.
    expect((aggregatedQuery("day", 100) as any).query).toEqual(range(100));
    expect((aggregatedQuery("week", 100, 200) as any).query).toEqual(
      range(100, 200),
    );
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

  it("asks for and returns the values behind grades and sensor health", () => {
    const aggs: any = (aggregatedQuery("week", 0) as any).aggs.sensors.aggs
      .buckets.aggs;
    expect(aggs).toMatchObject({
      stat_airScore: { avg: { field: "airScore" } },
      stat_airScoreMin: { min: { field: "airScore" } },
      stat_co2Max: { max: { field: "co2" } },
      stat_pm25Max: { max: { field: "pm25" } },
      stat_battery: { avg: { field: "batteryVoltage" } },
      stat_rssi: { avg: { field: "rssi" } },
    });
    const withStats = structuredClone(body) as any;
    Object.assign(
      withStats.aggregations.sensors.buckets[0].buckets.buckets[0],
      {
        stat_battery: { value: 2876.4567 },
        stat_rssi: { value: -81.5 },
        stat_co2Max: { value: null },
      },
    );
    const rows = parseAggregated(withStats);
    expect(rows[1]!.stats).toEqual({ battery: 2876.46, rssi: -81.5 });
    expect(rows[0]).not.toHaveProperty("stats");
  });

  it("adds a Ruuvi Air's averages, leaving out values it did not send", () => {
    const air = {
      aggregations: {
        sensors: {
          buckets: [
            {
              key: "cc",
              buckets: {
                buckets: [
                  {
                    key: 0,
                    doc_count: 3,
                    avgTemperature: { value: 21 },
                    air_co2: { value: 612.345 },
                    air_pm25: { value: 3.1 },
                    air_pm4: { value: null },
                  },
                ],
              },
            },
          ],
        },
      },
    };
    expect(parseAggregated(air)[0]!.air).toEqual({ co2: 612.35, pm25: 3.1 });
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

  it("returns a Ruuvi Air's fields, and none for a RuuviTag", () => {
    const body = (source: object) => ({
      hits: {
        hits: [
          {
            _source: {
              sensorMac: "aa",
              temperature: 21,
              timestamp: 100,
              ...source,
            },
          },
        ],
      },
    });
    expect(
      parseNewestReading(body({ co2: 650, pm25: 3.1, calibrating: true }), 100),
    ).toMatchObject({
      co2: 650,
      pm25: 3.1,
      pm10: null,
      vocIndex: null,
      calibrating: true,
    });
    expect(parseNewestReading(body({}), 100)).not.toHaveProperty("co2");
  });
});

describe("latest reading per sensor", () => {
  it("takes each recent sensor's newest reading in one request", () => {
    const query: any = latestReadingsQuery(1000);
    expect(query.query).toEqual(range(1000));
    expect(query.aggs.sensors.aggs.latest).toEqual({
      top_hits: { size: 1, sort: [{ timestamp: "desc" }] },
    });
    const hit = (sensorMac: string, timestamp: number) => ({
      key: sensorMac,
      latest: {
        hits: {
          hits: [{ _source: { sensorMac, temperature: 20, timestamp } }],
        },
      },
    });
    expect(
      parseLatestReadings(
        {
          aggregations: {
            sensors: { buckets: [hit("bb", 90), hit("aa", 100)] },
          },
        },
        130,
      ).map((r) => [r.sensorMac, r.secondsAgo]),
    ).toEqual([
      ["bb", 40],
      ["aa", 30],
    ]);
  });

  it("asks for quiet sensors' newest readings in one _msearch", () => {
    const lines = newestReadingsBody("readings", [
      { sensorMac: "cc", since: 500 },
      { sensorMac: "dd", since: 600 },
    ])
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines).toEqual([
      { index: "readings" },
      newestReadingQuery("cc", 500),
      { index: "readings" },
      newestReadingQuery("dd", 600),
    ]);
    expect(lines[1].query.bool.filter).toEqual([
      { term: { sensorMac: "cc" } },
      range(500),
    ]);
    const response = (sensorMac: string) => ({
      hits: {
        hits: [{ _source: { sensorMac, temperature: 20, timestamp: 600 } }],
      },
    });
    expect(
      parseNewestReadings(
        {
          responses: [
            response("cc"),
            { error: { type: "index_not_found_exception" }, status: 404 },
            response("dd"),
          ],
        },
        700,
      ).map((r) => r.sensorMac),
    ).toEqual(["cc", "dd"]);
  });

  it("finds quiet sensors' newest day in the rollups", () => {
    expect((rolledUpSensorsQuery(500) as any).query).toEqual(range(0, 500));
    expect(
      parseSensorKeys({
        aggregations: { sensors: { buckets: [{ key: "aa" }, { key: "cc" }] } },
      }),
    ).toEqual(["aa", "cc"]);
    const query: any = lastDayQuery(["cc"], 500);
    expect(query.query.bool.filter).toEqual([
      range(0, 500),
      { terms: { sensorMac: ["cc"] } },
    ]);
    const day = 86_400_000;
    expect(
      parseLastDay({
        aggregations: {
          sensors: {
            buckets: [
              {
                key: "cc",
                days: {
                  buckets: [
                    { key: day, doc_count: 3 },
                    { key: 2 * day, doc_count: 5 },
                    { key: 3 * day, doc_count: 0 },
                  ],
                },
              },
              { key: "dd", days: { buckets: [] } },
            ],
          },
        },
      }),
    ).toEqual([{ sensorMac: "cc", since: 2 * 86_400 }]);
  });
});

describe("mergeRows", () => {
  const row = (
    mac: string,
    timestamp: number,
    avg: number,
    min: number,
    max: number,
    dataPoints: number,
    humidity: number | null = null,
  ): AggregatedDataRow => ({
    sensorMac: mac,
    timestamp,
    avgTemperature: avg,
    minTemperature: min,
    maxTemperature: max,
    avgHumidity: humidity,
    minHumidity: humidity,
    maxHumidity: humidity,
    dataPoints,
  });

  it("joins a bucket split between rollups and readings, weighting averages", () => {
    expect(
      mergeRows([
        row("aa", 0, 20, 19, 21, 3, 40),
        row("bb", 0, 5, 5, 5, 1),
        row("aa", 0, 24, 18, 25, 1, null),
        row("aa", 3600, 22, 22, 22, 2, 50),
      ]),
    ).toEqual([
      row("aa", 0, 21, 18, 25, 4, 40),
      row("bb", 0, 5, 5, 5, 1),
      row("aa", 3600, 22, 22, 22, 2, 50),
    ]);
  });

  it("keeps the peaks of a split bucket and weights its other values", () => {
    const [merged] = mergeRows([
      {
        ...row("aa", 0, 20, 19, 21, 3),
        stats: { co2Max: 900, airScoreMin: 70, battery: 2900, rssi: -80 },
      },
      {
        ...row("aa", 0, 20, 19, 21, 1),
        stats: { co2Max: 1200, airScoreMin: 55, battery: 2800 },
      },
    ]);
    expect(merged!.stats).toEqual({
      co2Max: 1200,
      airScoreMin: 55,
      battery: 2875,
      rssi: -80,
    });
  });

  it("weights the Air averages of a split bucket like the others", () => {
    const [merged] = mergeRows([
      { ...row("cc", 0, 20, 20, 20, 3), air: { co2: 600, pm25: 2 } },
      { ...row("cc", 0, 20, 20, 20, 1), air: { co2: 1000 } },
    ]);
    expect(merged!.air).toEqual({ co2: 700, pm25: 2 });
  });
});
