import { describe, expect, it } from "vitest";
import { ChartSeries } from "../src/components/chart/ChartSeries.js";
import type { AggregatedSensorData } from "../src/types/index.js";

const bucket = (
  mac: string,
  timestamp: number,
  avg: number,
): AggregatedSensorData => ({
  sensorMac: mac,
  timestamp,
  avgTemperature: avg,
  minTemperature: avg - 1,
  maxTemperature: avg + 1,
  avgHumidity: 40,
  minHumidity: 39,
  maxHumidity: 41,
  count: 3,
  isAggregated: true,
});

const temps = (series: ChartSeries, mac: string) =>
  series
    .toPoints(true)
    .get(mac)
    ?.map((p) => [p.timestamp, p.temperature]);

describe("ChartSeries", () => {
  it("draws server buckets as they are, sorted by time", () => {
    const series = new ChartSeries();
    series.setSnapshot([bucket("AA", 7200, 21), bucket("aa", 3600, 20)], 86400);
    expect(temps(series, "aa")).toEqual([
      [3600, 20],
      [7200, 21],
    ]);
    expect(series.toPoints(true).get("aa")?.[0]).toMatchObject({
      temperatureMin: 19,
      temperatureMax: 21,
      humidity: 40,
      humidityMin: 39,
      humidityMax: 41,
    });
  });

  it("replaces a bucket the server recomputed instead of estimating it", () => {
    const series = new ChartSeries();
    series.setSnapshot([bucket("aa", 3600, 20)], 86400);
    series.upsertBuckets([bucket("aa", 3600, 20.4), bucket("aa", 7200, 22)]);
    expect(temps(series, "aa")).toEqual([
      [3600, 20.4],
      [7200, 22],
    ]);
  });

  it("adds the newest live reading after the last bucket only", () => {
    const series = new ChartSeries();
    series.setSnapshot([bucket("aa", 3600, 20)], 86400);
    series.addLiveReading({
      sensorMac: "AA",
      timestamp: 3700,
      temperature: 25,
      humidity: null,
    });
    series.addLiveReading({
      sensorMac: "aa",
      timestamp: 3650,
      temperature: 99,
      humidity: null,
    }); // older: ignored
    expect(temps(series, "aa")).toEqual([
      [3600, 20],
      [3700, 25],
    ]);
    series.upsertBuckets([bucket("aa", 7200, 21)]);
    expect(temps(series, "aa")).toEqual([
      [3600, 20],
      [7200, 21],
    ]);
  });

  it("shows a sensor that has only a live reading", () => {
    const series = new ChartSeries();
    series.setSnapshot([], 3600);
    series.addLiveReading({
      sensorMac: "bb",
      timestamp: 10,
      temperature: 5,
      humidity: 50,
    });
    expect(series.toPoints(true).get("bb")).toEqual([
      {
        sensorMac: "bb",
        timestamp: 10,
        temperature: 5,
        temperatureMin: 5,
        temperatureMax: 5,
        humidity: 50,
        humidityMin: 50,
        humidityMax: 50,
      },
    ]);
  });

  it("drops buckets that slid out of the range and leaves out humidity when hidden", () => {
    const series = new ChartSeries();
    series.setSnapshot([bucket("aa", 0, 1), bucket("aa", 3600, 2)], 3600);
    series.prune(4000);
    expect(temps(series, "aa")).toEqual([[3600, 2]]);
    expect(series.toPoints(false).get("aa")?.[0]?.humidity).toBeUndefined();
  });

  it("spans the selected range up to now", () => {
    const series = new ChartSeries();
    expect(series.timeWindow(5000)).toBeNull();
    series.setSnapshot([], 3600);
    expect(series.timeWindow(5000)).toEqual({ start: 1400, end: 5000 });
  });

  it("starts clean on a new snapshot", () => {
    const series = new ChartSeries();
    series.setSnapshot([bucket("aa", 0, 1)], 3600);
    series.addLiveReading({
      sensorMac: "aa",
      timestamp: 10,
      temperature: 5,
      humidity: null,
    });
    series.setSnapshot([bucket("bb", 0, 1)], 3600);
    expect([...series.toPoints(true).keys()]).toEqual(["bb"]);
  });

  it("carries a Ruuvi Air's values from buckets and live readings", () => {
    const series = new ChartSeries();
    series.setSnapshot(
      [{ ...bucket("cc", 3600, 21), air: { co2: 650, pm25: 3.1 } }],
      86400,
    );
    series.addLiveReading({
      sensorMac: "cc",
      timestamp: 4000,
      temperature: 21,
      humidity: 40,
      co2: 700,
      pm25: null,
    });
    const points = series.toPoints(true).get("cc")!;
    expect(points.map((p) => p.air)).toEqual([
      { co2: 650, pm25: 3.1 },
      { co2: 700 },
    ]);
    expect(series.toPoints(true).get("aa")).toBeUndefined();
  });

  it("leaves a RuuviTag's points without Air values", () => {
    const series = new ChartSeries();
    series.setSnapshot([bucket("aa", 3600, 21)], 86400);
    expect(series.toPoints(true).get("aa")![0]!.air).toBeUndefined();
  });
});
