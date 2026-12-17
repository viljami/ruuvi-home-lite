// Ruuvi Air only (data formats 6 and E1); absent for RuuviTags.
export interface AirQuality {
  pm1?: number | null; // µg/m³, E1 only
  pm25?: number | null;
  pm4?: number | null; // E1 only
  pm10?: number | null; // E1 only
  co2?: number | null; // ppm
  vocIndex?: number | null; // 100 = average
  noxIndex?: number | null; // 1 = baseline
  luminosity?: number | null; // lux
  calibrating?: boolean | null;
}

// The numeric AirQuality fields, for code that copies or checks them.
export const AIR_QUALITY_NUMBERS = [
  "pm1",
  "pm25",
  "pm4",
  "pm10",
  "co2",
  "vocIndex",
  "noxIndex",
  "luminosity",
] as const;

export type AirNumber = (typeof AIR_QUALITY_NUMBERS)[number];

// A bucket's average of each Air value its readings had.
export type AirAverages = Partial<Record<AirNumber, number>>;

export interface SensorReading extends AirQuality {
  sensorMac: string;
  temperature: number;
  humidity: number | null;
  timestamp: number;
}

export interface ExtendedSensorReading extends SensorReading {
  pressure: number | null;
  batteryVoltage: number | null;
  txPower: number | null;
  movementCounter: number | null;
  measurementSequence: number | null;
  accelerationX: number | null;
  accelerationY: number | null;
  accelerationZ: number | null;
}

export interface SensorReadingWithAge extends SensorReading {
  secondsAgo: number;
}

export interface ExtendedSensorReadingWithAge extends ExtendedSensorReading {
  secondsAgo: number;
}

export interface AggregatedSensorData {
  sensorMac: string;
  timestamp: number;
  avgTemperature: number;
  minTemperature: number;
  maxTemperature: number;
  avgHumidity: number | null;
  minHumidity: number | null;
  maxHumidity: number | null;
  air?: AirAverages; // a Ruuvi Air's buckets only
  count: number;
  isAggregated: true;
}

export interface RawSensorData extends SensorReading {
  isAggregated: false;
}

export type SensorDataPoint = AggregatedSensorData | RawSensorData;

export interface SensorMetadata {
  sensorMac: string;
  customName?: string;
  lastSeen?: number;
  isOnline: boolean;
}

export interface SensorName {
  sensorMac: string;
  customName: string;
  createdAt: number;
  updatedAt: number;
}

export type TimeRange = "hour" | "day" | "week" | "month" | "year";

export interface SensorBucketUpdate {
  sensorMac: string;
  timestamp: number;
  bucketData: {
    timestamp: number;
    avgTemperature: number;
    minTemperature: number;
    maxTemperature: number;
    avgHumidity: number | null;
    minHumidity: number | null;
    maxHumidity: number | null;
    dataPoints: number;
  };
  timeRange: TimeRange;
}

export interface ChartBounds {
  minTemp: number;
  maxTemp: number;
  minHum: number;
  maxHum: number;
}

export interface ChartArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChartScale {
  min: number;
  max: number;
}
