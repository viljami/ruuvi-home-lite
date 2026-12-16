import type { TimeRange } from "@ruuvi-home/shared";
import {
  BUCKET_SECONDS,
  TIME_RANGE_HOURS,
  type AggregatedDataRow,
} from "../sensor-store.js";
import { readingsIndexName } from "../edgewit/readings-index.js";

// Hourly rollups: one document per sensor per hour with the count, sum,
// minimum and maximum of temperature and humidity. The week, month and year
// views aggregate these instead of every reading, so they read ~168, ~720
// and ~8760 documents per sensor instead of millions. Pure functions, no I/O.

export const HOUR = 3600;
const MAX_SENSORS = 1000;

// Views that read the rollups; hour and day read every reading.
export const ROLLUP_RANGES: ReadonlySet<TimeRange> = new Set([
  "week",
  "month",
  "year",
]);

export interface HourlyDoc {
  sensorMac: string;
  timestamp: number; // start of the hour, epoch seconds
  count: number;
  temperatureSum: number;
  temperatureMin: number;
  temperatureMax: number;
  humidityCount: number;
  humiditySum: number | null;
  humidityMin: number | null;
  humidityMax: number | null;
}

export const HOURLY_INDEX_BODY = {
  settings: { number_of_shards: 1, number_of_replicas: 0 },
  mappings: {
    dynamic: "strict",
    properties: {
      sensorMac: { type: "keyword" },
      timestamp: { type: "date", format: "epoch_second" },
      count: { type: "integer" },
      temperatureSum: { type: "double" },
      temperatureMin: { type: "float" },
      temperatureMax: { type: "float" },
      humidityCount: { type: "integer" },
      humiditySum: { type: "double" },
      humidityMin: { type: "float" },
      humidityMax: { type: "float" },
    },
  },
};

export const hourStart = (epochSeconds: number): number =>
  Math.floor(epochSeconds / HOUR) * HOUR;

// Consecutive hours grouped into spans of at most `maxHours`, so one query
// rolls up a whole span. Each span is [from, to) in epoch seconds.
export function hourSpans(
  hours: Iterable<number>,
  maxHours: number = 24,
): { from: number; to: number }[] {
  const sorted = [...new Set(hours)].sort((a, b) => a - b);
  const spans: { from: number; to: number }[] = [];
  for (const hour of sorted) {
    const last = spans[spans.length - 1];
    if (last && last.to === hour && (last.to - last.from) / HOUR < maxHours) {
      last.to = hour + HOUR;
    } else {
      spans.push({ from: hour, to: hour + HOUR });
    }
  }
  return spans;
}

// Rolls up raw readings in [from, to).
export function rollupSourceQuery(
  from: number,
  to: number,
): Record<string, unknown> {
  return {
    size: 0,
    query: { range: { timestamp: { gte: from, lt: to } } },
    aggs: {
      sensors: {
        terms: { field: "sensorMac", size: MAX_SENSORS },
        aggs: {
          hours: {
            date_histogram: { field: "timestamp", fixed_interval: `${HOUR}s` },
            aggs: {
              temperature: { stats: { field: "temperature" } },
              humidity: { stats: { field: "humidity" } },
            },
          },
        },
      },
    },
  };
}

const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" ? value : null;

export function parseRollupSource(body: any): HourlyDoc[] {
  const docs: HourlyDoc[] = [];
  for (const sensor of body?.aggregations?.sensors?.buckets ?? []) {
    for (const hour of sensor?.hours?.buckets ?? []) {
      if (!hour.doc_count) {
        continue;
      }
      const humidityCount = Number(hour.humidity?.count ?? 0);
      docs.push({
        sensorMac: String(sensor.key),
        timestamp: Math.floor(Number(hour.key) / 1000),
        count: hour.doc_count,
        temperatureSum: Number(hour.temperature?.sum ?? 0),
        temperatureMin: Number(hour.temperature?.min ?? 0),
        temperatureMax: Number(hour.temperature?.max ?? 0),
        humidityCount,
        humiditySum: humidityCount ? numberOrNull(hour.humidity?.sum) : null,
        humidityMin: humidityCount ? numberOrNull(hour.humidity?.min) : null,
        humidityMax: humidityCount ? numberOrNull(hour.humidity?.max) : null,
      });
    }
  }
  return docs;
}

// `_bulk` body that writes (overwrites) each hour's document.
export function hourlyBulkBody(prefix: string, docs: HourlyDoc[]): string {
  const lines: string[] = [];
  for (const doc of docs) {
    const index = readingsIndexName(prefix, doc.timestamp);
    const fields = Object.fromEntries(
      Object.entries(doc).filter(([, value]) => value !== null),
    );
    lines.push(
      JSON.stringify({
        index: { _index: index, _id: `${doc.sensorMac}-${doc.timestamp}` },
      }),
      JSON.stringify(fields),
    );
  }
  return `${lines.join("\n")}\n`;
}

// Dashboard buckets for a long view, from the rollups. Averages are
// weighted by the number of readings in each hour.
export function hourlyAggregatedQuery(
  range: TimeRange,
  sinceSeconds?: number,
): Record<string, unknown> {
  const gte =
    sinceSeconds === undefined
      ? `now-${TIME_RANGE_HOURS[range]}h`
      : sinceSeconds;
  const agg = (kind: string, field: string) => ({ [kind]: { field } });
  return {
    size: 0,
    query: { range: { timestamp: { gte } } },
    aggs: {
      sensors: {
        terms: { field: "sensorMac", size: MAX_SENSORS },
        aggs: {
          buckets: {
            date_histogram: {
              field: "timestamp",
              fixed_interval: `${BUCKET_SECONDS[range]}s`,
            },
            aggs: {
              count: agg("sum", "count"),
              temperatureSum: agg("sum", "temperatureSum"),
              minTemperature: agg("min", "temperatureMin"),
              maxTemperature: agg("max", "temperatureMax"),
              humidityCount: agg("sum", "humidityCount"),
              humiditySum: agg("sum", "humiditySum"),
              minHumidity: agg("min", "humidityMin"),
              maxHumidity: agg("max", "humidityMax"),
            },
          },
        },
      },
    },
  };
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function parseHourlyAggregated(body: any): AggregatedDataRow[] {
  const rows: AggregatedDataRow[] = [];
  for (const sensor of body?.aggregations?.sensors?.buckets ?? []) {
    for (const bucket of sensor?.buckets?.buckets ?? []) {
      const count = Number(bucket.count?.value ?? 0);
      if (!count) {
        continue;
      }
      const humidityCount = Number(bucket.humidityCount?.value ?? 0);
      rows.push({
        sensorMac: String(sensor.key),
        timestamp: Math.floor(Number(bucket.key) / 1000),
        avgTemperature: round2(Number(bucket.temperatureSum?.value) / count),
        minTemperature: round2(Number(bucket.minTemperature?.value ?? 0)),
        maxTemperature: round2(Number(bucket.maxTemperature?.value ?? 0)),
        avgHumidity: humidityCount
          ? round2(Number(bucket.humiditySum?.value) / humidityCount)
          : null,
        minHumidity: humidityCount
          ? round2(Number(bucket.minHumidity?.value))
          : null,
        maxHumidity: humidityCount
          ? round2(Number(bucket.maxHumidity?.value))
          : null,
        dataPoints: count,
      });
    }
  }
  return rows.sort(
    (a, b) =>
      a.timestamp - b.timestamp || a.sensorMac.localeCompare(b.sensorMac),
  );
}

// Readings per hour in [from, to): `doc_count` for raw readings, the sum of
// `count` for rollups. Used to find hours whose rollup is missing or stale.
export function hourCountsQuery(
  from: number,
  to: number,
  rollup: boolean,
): Record<string, unknown> {
  return {
    size: 0,
    query: { range: { timestamp: { gte: from, lt: to } } },
    aggs: {
      hours: {
        date_histogram: { field: "timestamp", fixed_interval: `${HOUR}s` },
        ...(rollup ? { aggs: { count: { sum: { field: "count" } } } } : {}),
      },
    },
  };
}

export function parseHourCounts(body: any, rollup: boolean): Map<number, number> {
  const counts = new Map<number, number>();
  for (const bucket of body?.aggregations?.hours?.buckets ?? []) {
    const count = rollup ? Number(bucket.count?.value ?? 0) : bucket.doc_count;
    if (count) {
      counts.set(Math.floor(Number(bucket.key) / 1000), count);
    }
  }
  return counts;
}

// Hours whose rollup count differs from the raw count.
export function staleHours(
  raw: Map<number, number>,
  rolledUp: Map<number, number>,
): number[] {
  const hours = new Set([...raw.keys(), ...rolledUp.keys()]);
  return [...hours]
    .filter((hour) => (raw.get(hour) ?? 0) !== (rolledUp.get(hour) ?? 0))
    .sort((a, b) => a - b);
}
