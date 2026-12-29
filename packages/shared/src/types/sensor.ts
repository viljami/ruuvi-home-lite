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

// More of a bucket, for air quality grades and sensor health. Readings
// stored before these values were indexed have none until the background
// update reaches them.
export interface BucketStats {
  airScore?: number; // average Ruuvi air quality score, 0 to 100
  airScoreMin?: number; // the worst moment
  co2Max?: number;
  pm25Max?: number;
  battery?: number; // mV, average
  rssi?: number; // dBm, average
  dewPoint?: number; // °C, average
  absoluteHumidity?: number; // g/m³, average
}

export interface SensorReading extends AirQuality {
  sensorMac: string;
  temperature: number;
  humidity: number | null;
  timestamp: number;
}

// Where a reading came from: heard by the Ruuvi Gateway, or copied from
// Ruuvi Cloud (every 15 minutes at best, so it says nothing of reception).
export type ReadingSource = "gateway" | "cloud";

export interface ExtendedSensorReading extends SensorReading {
  // Signal strength at the gateway (dBm) and the gateway that heard it;
  // absent in messages without them.
  rssi?: number | null;
  gatewayMac?: string | null;
  source?: ReadingSource;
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
  stats?: BucketStats; // only the values the bucket's readings had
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

// What the sensor measures, chosen by the admin. Analyses read these, never
// the name: "outdoor" switches on everything that compares with outdoors.
export const KNOWN_SENSOR_TAGS = [
  "outdoor",
  "bedroom",
  "living",
  "kitchen",
  "bathroom",
  "sauna",
  "fridge",
  "freezer",
  "heating",
] as const;

export const MAX_SENSOR_TAGS = 8;
export const MAX_TAG_LENGTH = 20;

// Lowercase letters, digits and dashes; anything else is dropped. Null when
// nothing is left.
export function cleanTag(tag: unknown): string | null {
  if (typeof tag !== "string") return null;
  const clean = tag
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9\u00e0-\u00ff-]/g, "")
    .slice(0, MAX_TAG_LENGTH);
  return clean.length > 0 ? clean : null;
}

export function cleanTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const clean = tags.flatMap((tag) => cleanTag(tag) ?? []);
  return [...new Set(clean)].slice(0, MAX_SENSOR_TAGS);
}

// A tag to offer for a sensor from its name, in a few languages. Only a
// suggestion: nothing is tagged until the admin says so.
const NAME_HINTS: readonly [RegExp, string][] = [
  [/ulko|outdoor|outside|ute|piha|terass|balcon|parveke/i, "outdoor"],
  [/sauna/i, "sauna"],
  [/j\u00e4\u00e4kaappi|fridge|kylsk/i, "fridge"],
  [/pakasti|freezer|frys/i, "freezer"],
  [/makuu|bedroom|sovrum/i, "bedroom"],
  [/olohuone|living|vardagsrum/i, "living"],
  [/keitti|kitchen|k\u00f6k/i, "kitchen"],
  [/kylpy|bath|wc|suihku|pesu/i, "bathroom"],
];

export function suggestTag(name: string): string | null {
  return NAME_HINTS.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

export interface SensorName {
  sensorMac: string;
  customName: string; // empty for a sensor without a name of its own
  tags?: string[];
  color?: string; // "#rrggbb", given once and never changed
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

// Bucket width the dashboard draws for each range, in seconds: 60 to 365
// points per sensor. Every reading is stored, so each bucket aggregates
// many readings.
export const BUCKET_SECONDS: Readonly<Record<TimeRange, number>> = {
  hour: 60,
  day: 900,
  week: 3600,
  month: 21600,
  year: 86400,
};
