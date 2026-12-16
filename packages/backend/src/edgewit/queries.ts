import type { SensorName, TimeRange } from "@ruuvi-home/shared";
import {
  BUCKET_SECONDS,
  TIME_RANGE_HOURS,
  type AggregatedDataRow,
  type LatestSensorReading,
} from "../sensor-store.js";

// Builds Edgewit (OpenSearch) query bodies and turns responses back into the
// rows the dashboard already understands. Pure functions, no I/O.

const MAX_SENSORS = 1000;

const round2 = (value: number): number => Math.round(value * 100) / 100;
const roundOrNull = (value: unknown): number | null =>
  typeof value === "number" ? round2(value) : null;
const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" ? value : null;

function histogram(range: TimeRange): Record<string, unknown> {
  // A calendar month reads better than a fixed 30-day bucket for a year.
  const interval =
    range === "year"
      ? { calendar_interval: "month" }
      : { fixed_interval: `${BUCKET_SECONDS[range]}s` };
  return { field: "timestamp", ...interval };
}

// Buckets for the whole range, or only those starting at or after
// `sinceSeconds` (epoch seconds) for incremental updates.
export function aggregatedQuery(
  range: TimeRange,
  sinceSeconds?: number,
): Record<string, unknown> {
  const stat = (kind: string, field: string) => ({ [kind]: { field } });
  const gte =
    sinceSeconds === undefined
      ? `now-${TIME_RANGE_HOURS[range]}h`
      : sinceSeconds;
  return {
    size: 0,
    query: { range: { timestamp: { gte } } },
    aggs: {
      sensors: {
        terms: { field: "sensorMac", size: MAX_SENSORS },
        aggs: {
          buckets: {
            date_histogram: histogram(range),
            aggs: {
              avgTemperature: stat("avg", "temperature"),
              minTemperature: stat("min", "temperature"),
              maxTemperature: stat("max", "temperature"),
              avgHumidity: stat("avg", "humidity"),
              minHumidity: stat("min", "humidity"),
              maxHumidity: stat("max", "humidity"),
            },
          },
        },
      },
    },
  };
}

export function parseAggregated(body: any): AggregatedDataRow[] {
  const rows: AggregatedDataRow[] = [];
  for (const sensor of body?.aggregations?.sensors?.buckets ?? []) {
    for (const bucket of sensor?.buckets?.buckets ?? []) {
      if (!bucket.doc_count) {
        continue; // empty gap buckets carry no values
      }
      rows.push({
        sensorMac: String(sensor.key),
        timestamp: Math.floor(Number(bucket.key) / 1000),
        avgTemperature: round2(bucket.avgTemperature?.value ?? 0),
        minTemperature: round2(bucket.minTemperature?.value ?? 0),
        maxTemperature: round2(bucket.maxTemperature?.value ?? 0),
        avgHumidity: roundOrNull(bucket.avgHumidity?.value),
        minHumidity: roundOrNull(bucket.minHumidity?.value),
        maxHumidity: roundOrNull(bucket.maxHumidity?.value),
        dataPoints: bucket.doc_count,
      });
    }
  }
  return rows.sort(
    (a, b) =>
      a.timestamp - b.timestamp || a.sensorMac.localeCompare(b.sensorMac),
  );
}

// Step 1 of "latest reading per sensor": which sensors exist. Edgewit has no
// `top_hits`, so step 2 asks for each sensor's newest document.
export function knownSensorsQuery(): Record<string, unknown> {
  return {
    size: 0,
    aggs: { sensors: { terms: { field: "sensorMac", size: MAX_SENSORS } } },
  };
}

export function parseKnownSensors(body: any): string[] {
  return (body?.aggregations?.sensors?.buckets ?? [])
    .map((bucket: any) => String(bucket.key))
    .sort();
}

export function newestReadingQuery(sensorMac: string): Record<string, unknown> {
  return {
    size: 1,
    sort: [{ timestamp: "desc" }],
    query: { term: { sensorMac } },
  };
}

export function parseNewestReading(
  body: any,
  nowSeconds: number,
): LatestSensorReading | null {
  const source = body?.hits?.hits?.[0]?._source;
  if (!source) {
    return null;
  }
  return {
    sensorMac: String(source.sensorMac),
    temperature: round2(source.temperature),
    humidity: roundOrNull(source.humidity),
    timestamp: source.timestamp,
    pressure: roundOrNull(source.pressure),
    batteryVoltage: numberOrNull(source.batteryVoltage),
    txPower: numberOrNull(source.txPower),
    movementCounter: numberOrNull(source.movementCounter),
    measurementSequence: numberOrNull(source.measurementSequence),
    accelerationX: numberOrNull(source.accelerationX),
    accelerationY: numberOrNull(source.accelerationY),
    accelerationZ: numberOrNull(source.accelerationZ),
    secondsAgo: nowSeconds - source.timestamp,
  };
}

export const SENSOR_NAMES_INDEX_BODY = {
  settings: { number_of_shards: 1, number_of_replicas: 0 },
  mappings: {
    dynamic: "strict",
    properties: {
      sensorMac: { type: "keyword" },
      customName: { type: "keyword" },
      createdAt: { type: "long" },
      updatedAt: { type: "long" },
    },
  },
};

export function sensorNamesQuery(): Record<string, unknown> {
  return { size: MAX_SENSORS, sort: [{ sensorMac: "asc" }] };
}

export function parseSensorNames(body: any): SensorName[] {
  return (body?.hits?.hits ?? []).map((hit: any) => ({
    sensorMac: hit._source.sensorMac,
    customName: hit._source.customName,
    createdAt: hit._source.createdAt,
    updatedAt: hit._source.updatedAt,
  }));
}

// Keeps createdAt from the first time a name was set.
export function setSensorNameUpdate(
  sensorMac: string,
  customName: string,
  nowSeconds: number,
): Record<string, unknown> {
  return {
    doc: { customName, updatedAt: nowSeconds },
    upsert: {
      sensorMac,
      customName,
      createdAt: nowSeconds,
      updatedAt: nowSeconds,
    },
  };
}
