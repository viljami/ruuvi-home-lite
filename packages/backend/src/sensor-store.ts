import type {
  AggregatedSensorData,
  ExtendedSensorReadingWithAge,
  SensorName,
  TimeRange,
} from "@ruuvi-home/shared";

// What the web server and sensor service need from storage. The SQLite
// `Database` and the Edgewit `EdgewitStore` both provide it.

export interface AggregatedDataRow
  extends Omit<AggregatedSensorData, "count" | "isAggregated"> {
  dataPoints: number;
}

export type LatestSensorReading = ExtendedSensorReadingWithAge;

export interface SensorStore {
  getAggregatedHistoricalData(timeRange: string): Promise<AggregatedDataRow[]>;
  getLatestSensorReadings(): Promise<LatestSensorReading[]>;
  getSensorNames(): Promise<SensorName[]>;
  setSensorName(sensorMac: string, customName: string): Promise<void>;
  deleteSensorName(sensorMac: string): Promise<void>;
  close(): void;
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

export function parseTimeRange(value: string): TimeRange | null {
  const clean = value.toLowerCase().replace(/[^a-z]/g, "");
  return clean in TIME_RANGE_HOURS ? (clean as TimeRange) : null;
}
