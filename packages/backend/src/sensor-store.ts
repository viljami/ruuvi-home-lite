import type {
  AggregatedSensorData,
  ExtendedSensorReadingWithAge,
  SensorName,
  TimeRange,
} from "@ruuvi-home/shared";

// What the web server needs from the readings store (Edgewit) and the sensor
// service from the sensor-name store (a NATS KV bucket).

export interface AggregatedDataRow
  extends Omit<AggregatedSensorData, "count" | "isAggregated"> {
  dataPoints: number;
}

export type LatestSensorReading = ExtendedSensorReadingWithAge;

export interface ReadingStore {
  getAggregatedHistoricalData(timeRange: string): Promise<AggregatedDataRow[]>;
  // The open bucket and the one before it, for live chart updates.
  getRecentBuckets(timeRange: TimeRange): Promise<AggregatedDataRow[]>;
  getLatestSensorReadings(): Promise<LatestSensorReading[]>;
}

export interface SensorNameStore {
  getSensorNames(): Promise<SensorName[]>;
  setSensorName(sensorMac: string, customName: string): Promise<void>;
  deleteSensorName(sensorMac: string): Promise<void>;
}

export const TIME_RANGE_HOURS: Record<TimeRange, number> = {
  hour: 1,
  day: 24,
  week: 168,
  month: 720,
  year: 8760,
};

// Bucket width the dashboard draws for each range, in seconds.
export const BUCKET_SECONDS: Record<TimeRange, number> = {
  hour: 300,
  day: 3600,
  week: 21600,
  month: 86400,
  year: 2592000,
};

export const rangeSeconds = (range: TimeRange): number =>
  TIME_RANGE_HOURS[range] * 3600;

// Start (epoch seconds) of the bucket before the one that holds `now`.
// Fixed buckets align to the epoch, as in Edgewit's `fixed_interval`; the
// year view uses calendar months (UTC).
export function previousBucketStart(
  range: TimeRange,
  nowSeconds: number,
): number {
  if (range === "year") {
    const now = new Date(nowSeconds * 1000);
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1) / 1000;
  }
  const size = BUCKET_SECONDS[range];
  return Math.floor(nowSeconds / size) * size - size;
}

export function parseTimeRange(value: string): TimeRange | null {
  const clean = value.toLowerCase().replace(/[^a-z]/g, "");
  return clean in TIME_RANGE_HOURS ? (clean as TimeRange) : null;
}
