import { AIR_QUALITY_NUMBERS, airQualityScore } from "@ruuvi-home/shared";
import type {
  AggregatedSensorData,
  AirAverages,
  SensorReading,
} from "../../types/index.js";
import type { AirLaneKey } from "./ChartMetrics.js";

// The chart's data model. Buckets come only from the server (Edgewit
// aggregations), never estimated here. A live reading newer than a sensor's
// last bucket is drawn as one extra point: the "live tail" up to now.

export interface ChartDataPoint {
  sensorMac: string;
  timestamp: number;
  temperature?: number;
  temperatureMin?: number;
  temperatureMax?: number;
  humidity?: number;
  humidityMin?: number;
  humidityMax?: number;
  air?: AirAverages; // a Ruuvi Air's values
  airScore?: number; // Ruuvi's air quality score, 0 to 100
}

// What a point has for one lane of the Air strip.
export function laneValue(
  point: ChartDataPoint,
  key: AirLaneKey,
): number | undefined {
  return key === "airScore" ? point.airScore : point.air?.[key];
}

export function bucketToPoint(
  bucket: AggregatedSensorData,
  showHumidity: boolean,
): ChartDataPoint {
  const point: ChartDataPoint = {
    sensorMac: bucket.sensorMac,
    timestamp: bucket.timestamp,
  };
  if (bucket.avgTemperature !== null) {
    point.temperature = bucket.avgTemperature;
    if (bucket.minTemperature != null)
      point.temperatureMin = bucket.minTemperature;
    if (bucket.maxTemperature != null)
      point.temperatureMax = bucket.maxTemperature;
  }
  if (showHumidity && bucket.avgHumidity !== null) {
    point.humidity = bucket.avgHumidity;
    if (bucket.minHumidity != null) point.humidityMin = bucket.minHumidity;
    if (bucket.maxHumidity != null) point.humidityMax = bucket.maxHumidity;
  }
  if (bucket.air) point.air = { ...bucket.air };
  // The server's average of the readings' scores; for buckets stored before
  // it kept them, the score of the bucket's averages.
  const score =
    bucket.stats?.airScore ??
    airQualityScore(bucket.air?.co2, bucket.air?.pm25);
  if (score != null) point.airScore = score;
  return point;
}

export function readingToPoint(
  reading: SensorReading,
  showHumidity: boolean,
): ChartDataPoint {
  const point: ChartDataPoint = {
    sensorMac: reading.sensorMac,
    timestamp: reading.timestamp,
    temperature: reading.temperature,
    temperatureMin: reading.temperature,
    temperatureMax: reading.temperature,
  };
  if (showHumidity && reading.humidity !== null) {
    point.humidity = reading.humidity;
    point.humidityMin = reading.humidity;
    point.humidityMax = reading.humidity;
  }
  const air = readingAir(reading);
  if (air) point.air = air;
  const score = reading.calibrating
    ? null
    : airQualityScore(reading.co2, reading.pm25);
  if (score !== null) point.airScore = score;
  return point;
}

function readingAir(reading: SensorReading): AirAverages | null {
  const air: AirAverages = {};
  for (const field of AIR_QUALITY_NUMBERS) {
    const value = reading[field];
    if (typeof value === "number") air[field] = value;
  }
  return Object.keys(air).length > 0 ? air : null;
}

export class ChartSeries {
  // sensor -> bucket timestamp -> bucket
  private buckets = new Map<string, Map<number, AggregatedSensorData>>();
  private live = new Map<string, SensorReading>();
  private rangeSeconds = 0;

  // Replaces everything with a fresh snapshot for a (new) time range.
  setSnapshot(rows: AggregatedSensorData[], rangeSeconds: number): void {
    this.buckets.clear();
    this.live.clear();
    this.rangeSeconds = rangeSeconds;
    this.upsertBuckets(rows);
  }

  // Adds or replaces buckets by sensor and timestamp.
  upsertBuckets(rows: AggregatedSensorData[]): void {
    for (const row of rows) {
      const mac = row.sensorMac.toLowerCase();
      let sensor = this.buckets.get(mac);
      if (!sensor) {
        sensor = new Map();
        this.buckets.set(mac, sensor);
      }
      sensor.set(row.timestamp, { ...row, sensorMac: mac });
    }
  }

  addLiveReading(reading: SensorReading): void {
    const mac = reading.sensorMac.toLowerCase();
    const current = this.live.get(mac);
    if (!current || reading.timestamp >= current.timestamp) {
      this.live.set(mac, { ...reading, sensorMac: mac });
    }
  }

  // Drops buckets that slid out of the range window.
  prune(nowSeconds: number): void {
    if (this.rangeSeconds <= 0) return;
    const oldest = nowSeconds - this.rangeSeconds;
    this.buckets.forEach((sensor) => {
      sensor.forEach((_bucket, timestamp) => {
        if (timestamp < oldest) sensor.delete(timestamp);
      });
    });
  }

  // The visible time window for the current range, or null before the
  // first snapshot.
  timeWindow(nowSeconds: number): { start: number; end: number } | null {
    return this.rangeSeconds > 0
      ? { start: nowSeconds - this.rangeSeconds, end: nowSeconds }
      : null;
  }

  // Points per sensor, sorted by time, ready to draw.
  toPoints(showHumidity: boolean): Map<string, ChartDataPoint[]> {
    const result = new Map<string, ChartDataPoint[]>();
    const macs = new Set([...this.buckets.keys(), ...this.live.keys()]);
    macs.forEach((mac) => {
      const points = [...(this.buckets.get(mac)?.values() ?? [])]
        .sort((a, b) => a.timestamp - b.timestamp)
        .map((bucket) => bucketToPoint(bucket, showHumidity));
      const live = this.live.get(mac);
      const last = points[points.length - 1];
      if (live && (!last || live.timestamp > last.timestamp)) {
        points.push(readingToPoint(live, showHumidity));
      }
      if (points.length > 0) result.set(mac, points);
    });
    return result;
  }
}
