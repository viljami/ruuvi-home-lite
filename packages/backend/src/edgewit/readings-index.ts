import type { ExtendedSensorReading } from "@ruuvi-home/shared";

// Readings live in one Edgewit index per UTC month: `<prefix>-YYYY.MM`.
// Whole months are deleted to enforce retention, because Edgewit has no
// index lifecycle policies or delete-by-query, and it never creates an index
// on write: the ingester creates each month's index before writing to it.

export const DEFAULT_READINGS_PREFIX = "ruuvi-readings";

const FLOAT_FIELDS = [
  "temperature",
  "humidity",
  "pressure",
  "accelerationX",
  "accelerationY",
  "accelerationZ",
] as const;
const INTEGER_FIELDS = [
  "batteryVoltage",
  "txPower",
  "movementCounter",
  "measurementSequence",
] as const;

export const READINGS_INDEX_BODY = {
  settings: { number_of_shards: 1, number_of_replicas: 0 },
  mappings: {
    dynamic: "strict",
    properties: {
      sensorMac: { type: "keyword" },
      timestamp: { type: "date", format: "epoch_second" },
      ...Object.fromEntries(FLOAT_FIELDS.map((f) => [f, { type: "float" }])),
      ...Object.fromEntries(
        INTEGER_FIELDS.map((f) => [f, { type: "integer" }]),
      ),
    },
  },
};

export function monthKey(epochSeconds: number): string {
  const date = new Date(epochSeconds * 1000);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${date.getUTCFullYear()}.${month}`;
}

export function readingsIndexName(
  prefix: string,
  epochSeconds: number,
): string {
  return `${prefix}-${monthKey(epochSeconds)}`;
}

export function readingsPattern(prefix: string): string {
  return `${prefix}-*`;
}

// The current month and the next one, so ingest never waits on index creation
// at a month boundary.
export function indicesToEnsure(prefix: string, nowSeconds: number): string[] {
  const now = new Date(nowSeconds * 1000);
  const nextMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  return [
    readingsIndexName(prefix, nowSeconds),
    readingsIndexName(prefix, nextMonth / 1000),
  ];
}

// Start (epoch seconds) of the oldest month the retention window keeps.
// Readings older than this are not stored: their index would be deleted.
export function retentionStart(
  nowSeconds: number,
  retentionMonths: number,
): number {
  const now = new Date(nowSeconds * 1000);
  return (
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - retentionMonths, 1) /
    1000
  );
}

// Indices whose whole month ended more than `retentionMonths` ago.
// Names that do not match `<prefix>-YYYY.MM` are never selected.
export function indicesPastRetention(
  prefix: string,
  existing: string[],
  nowSeconds: number,
  retentionMonths: number,
): string[] {
  const now = new Date(nowSeconds * 1000);
  const currentMonthIndex = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const pattern = new RegExp(`^${escapeRegExp(prefix)}-(\\d{4})\\.(\\d{2})$`);
  return existing.filter((name) => {
    const match = pattern.exec(name);
    if (!match) {
      return false;
    }
    const monthIndex = Number(match[1]) * 12 + (Number(match[2]) - 1);
    // The month ends at monthIndex + 1; keep it until that end is old enough.
    return currentMonthIndex - (monthIndex + 1) >= retentionMonths;
  });
}

// Same reading heard twice (redelivery, or two gateways) gets the same id.
export function readingId(reading: ExtendedSensorReading): string {
  const sequence = reading.measurementSequence ?? "x";
  return `${reading.sensorMac}-${reading.timestamp}-${sequence}`;
}

export function readingDocument(
  reading: ExtendedSensorReading,
): Record<string, number | string> {
  const doc: Record<string, number | string> = {
    sensorMac: reading.sensorMac,
    timestamp: reading.timestamp,
    temperature: reading.temperature,
  };
  for (const field of [...FLOAT_FIELDS, ...INTEGER_FIELDS]) {
    const value = reading[field];
    if (typeof value === "number" && !Number.isNaN(value)) {
      doc[field] = value;
    }
  }
  return doc;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
