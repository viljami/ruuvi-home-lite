import {
  absoluteHumidity,
  airQualityScore,
  dewPoint,
  type ExtendedSensorReading,
} from "@ruuvi-home/shared";

// Every reading lives in one Edgewit index. Its `index.data.retention`
// setting (days, from Amazon OpenSearch Serverless; ADR 0012 in Edgewit)
// makes Edgewit delete readings older than the retention window by their
// `timestamp`, dropping whole segments as they expire.

export const DEFAULT_READINGS_INDEX = "ruuvi-readings";

// Goes up when readingDocument gives a reading more fields. An index filled
// by an earlier version is brought up to date in the background
// (backfill/), without deleting anything.
//   2: rssi, gatewayMac, source, dewPoint, absoluteHumidity, airScore
export const READINGS_SCHEMA_VERSION = 2;
export const DAY = 86_400;

const FLOAT_FIELDS = [
  "temperature",
  "humidity",
  "pressure",
  "accelerationX",
  "accelerationY",
  "accelerationZ",
  "pm1",
  "pm25",
  "pm4",
  "pm10",
  "luminosity",
  // Worked out from the reading when it is stored (DERIVED below).
  "dewPoint",
  "absoluteHumidity",
  "airScore",
] as const;
const INTEGER_FIELDS = [
  "batteryVoltage",
  "txPower",
  "movementCounter",
  "measurementSequence",
  "co2",
  "vocIndex",
  "noxIndex",
  "rssi",
] as const;
const KEYWORD_FIELDS = ["gatewayMac", "source"] as const;
const BOOLEAN_FIELDS = ["calibrating"] as const;

export const READINGS_MAPPINGS = {
  dynamic: "strict",
  properties: {
    sensorMac: { type: "keyword" },
    timestamp: { type: "date", format: "epoch_second" },
    ...Object.fromEntries(FLOAT_FIELDS.map((f) => [f, { type: "float" }])),
    ...Object.fromEntries(INTEGER_FIELDS.map((f) => [f, { type: "integer" }])),
    ...Object.fromEntries(BOOLEAN_FIELDS.map((f) => [f, { type: "boolean" }])),
    ...Object.fromEntries(KEYWORD_FIELDS.map((f) => [f, { type: "keyword" }])),
  },
};

// For `PUT /{index}/_mapping` on an index created by an earlier version:
// Edgewit adds the fields it lacks and keeps the ones it has.
export const readingsMappingUpdate = () => ({
  properties: READINGS_MAPPINGS.properties,
});

// The retention setting alone, for `PUT /{index}/_settings` on an existing
// index, so a changed RETENTION_DAYS applies from Edgewit's next sweep.
export const retentionSettings = (retentionDays: number) => ({
  "index.data.retention": String(retentionDays),
});

export function readingsIndexBody(retentionDays: number) {
  return {
    settings: {
      number_of_shards: 1,
      number_of_replicas: 0,
      "index.timestamp_field": "timestamp",
      ...retentionSettings(retentionDays),
    },
    mappings: READINGS_MAPPINGS,
  };
}

// Start (epoch seconds) of the retention window. Older readings are not
// written: Edgewit would delete them at its next sweep.
export const retentionStart = (nowSeconds: number, retentionDays: number) =>
  nowSeconds - retentionDays * DAY;

// Same reading heard twice (redelivery, or two gateways) gets the same id.
export function readingId(reading: ExtendedSensorReading): string {
  const sequence = reading.measurementSequence ?? "x";
  return `${reading.sensorMac}-${reading.timestamp}-${sequence}`;
}

// Values the index keeps beside what the sensor sent, so searches,
// summaries and detectors can use them. The air quality score is left out
// while a Ruuvi Air calibrates: its CO2 is not to be trusted then.
export function derivedValues(
  reading: ExtendedSensorReading,
): Record<"dewPoint" | "absoluteHumidity" | "airScore", number | null> {
  const { temperature, humidity } = reading;
  const hasHumidity = typeof humidity === "number";
  return {
    dewPoint: hasHumidity ? dewPoint(temperature, humidity) : null,
    absoluteHumidity: hasHumidity
      ? absoluteHumidity(temperature, humidity)
      : null,
    airScore: reading.calibrating
      ? null
      : airQualityScore(reading.co2, reading.pm25),
  };
}

export function readingDocument(
  reading: ExtendedSensorReading,
): Record<string, number | string | boolean> {
  const doc: Record<string, number | string | boolean> = {
    sensorMac: reading.sensorMac,
    timestamp: reading.timestamp,
    temperature: reading.temperature,
  };
  const values: Record<string, unknown> = {
    ...reading,
    ...derivedValues(reading),
  };
  for (const field of [...FLOAT_FIELDS, ...INTEGER_FIELDS]) {
    const value = values[field];
    if (typeof value === "number" && !Number.isNaN(value)) {
      doc[field] = value;
    }
  }
  for (const field of BOOLEAN_FIELDS) {
    const value = reading[field];
    if (typeof value === "boolean") {
      doc[field] = value;
    }
  }
  for (const field of KEYWORD_FIELDS) {
    const value = reading[field];
    if (typeof value === "string" && value.length > 0) {
      doc[field] = value;
    }
  }
  return doc;
}
