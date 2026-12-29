import {
  AIR_QUALITY_NUMBERS,
  type AirAverages,
  type BucketStats,
  type TimeRange,
} from "@ruuvi-home/shared";
import {
  BUCKET_SECONDS,
  type AggregatedDataRow,
  type LatestSensorReading,
} from "../sensor-store.js";

import {
  SLOT_SECONDS,
  slotRanges,
  type CoverageRequest,
  type SlotRange,
} from "../coverage.js";

// Builds Edgewit (OpenSearch) query bodies and turns responses back into the
// rows the dashboard already understands. Pure functions, no I/O.

const MAX_SENSORS = 1000;

// One document per search: the newest by `timestamp`.
const newestFirst = { size: 1, sort: [{ timestamp: "desc" }] };

const round2 = (value: number): number => Math.round(value * 100) / 100;
const roundOrNull = (value: unknown): number | null =>
  typeof value === "number" ? round2(value) : null;
const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" ? value : null;

function histogram(range: TimeRange): Record<string, unknown> {
  return { field: "timestamp", fixed_interval: `${BUCKET_SECONDS[range]}s` };
}

// A `timestamp` range in epoch seconds, [from, to). The format is explicit
// because a rollup index maps its timestamp as a plain `date`, where a bare
// number would be read as milliseconds.
export function timestampRange(
  from: number,
  to?: number,
): Record<string, unknown> {
  return {
    range: {
      timestamp: {
        gte: from,
        ...(to === undefined ? {} : { lt: to }),
        format: "epoch_second",
      },
    },
  };
}

// Buckets of `range`'s width from `from` (epoch seconds) up to `to`, or to
// the newest reading. The same body works on the readings index and on the
// rollup index, which Edgewit answers from the hourly summaries. Each bucket
// also averages the Ruuvi Air values (`air_<field>`).
export function aggregatedQuery(
  range: TimeRange,
  from: number,
  to?: number,
): Record<string, unknown> {
  const stat = (kind: string, field: string) => ({ [kind]: { field } });
  return {
    size: 0,
    query: timestampRange(from, to),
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
              ...Object.fromEntries(
                AIR_QUALITY_NUMBERS.map((f) => [`air_${f}`, stat("avg", f)]),
              ),
              ...Object.fromEntries(
                BUCKET_STATS.map(([name, kind, field]) => [
                  `stat_${name}`,
                  stat(kind, field),
                ]),
              ),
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
        ...airAverages(bucket),
        ...bucketStats(bucket),
        dataPoints: bucket.doc_count,
      });
    }
  }
  return rows.sort(
    (a, b) =>
      a.timestamp - b.timestamp || a.sensorMac.localeCompare(b.sensorMac),
  );
}

// More of each bucket: [name in BucketStats, aggregation, field]. Every one
// is a metric the hourly summaries keep (rollup/rollup-job.ts).
const BUCKET_STATS: readonly [keyof BucketStats, string, string][] = [
  ["airScore", "avg", "airScore"],
  ["airScoreMin", "min", "airScore"],
  ["co2Max", "max", "co2"],
  ["pm25Max", "max", "pm25"],
  ["battery", "avg", "batteryVoltage"],
  ["rssi", "avg", "rssi"],
  ["dewPoint", "avg", "dewPoint"],
  ["absoluteHumidity", "avg", "absoluteHumidity"],
];

function bucketStats(bucket: any): { stats?: BucketStats } {
  const stats: BucketStats = {};
  for (const [name] of BUCKET_STATS) {
    const value = bucket[`stat_${name}`]?.value;
    if (typeof value === "number" && Number.isFinite(value)) {
      stats[name] = round2(value);
    }
  }
  return Object.keys(stats).length > 0 ? { stats } : {};
}

// The bucket's Air averages, only when it has any: a RuuviTag's bucket
// keeps its shape.
function airAverages(bucket: any): { air?: AirAverages } {
  const air: AirAverages = {};
  for (const field of AIR_QUALITY_NUMBERS) {
    const value = bucket[`air_${field}`]?.value;
    if (typeof value === "number") {
      air[field] = round2(value);
    }
  }
  return Object.keys(air).length > 0 ? { air } : {};
}

// Joins rows of the same sensor and bucket, such as a bucket that the
// rollups cover in part and the newest readings in part: counts add up,
// minimums and maximums combine, and averages are weighted by the counts.
export function mergeRows(rows: AggregatedDataRow[]): AggregatedDataRow[] {
  const merged = new Map<string, AggregatedDataRow>();
  for (const row of rows) {
    const key = `${row.sensorMac}@${row.timestamp}`;
    const seen = merged.get(key);
    merged.set(key, seen ? combine(seen, row) : { ...row });
  }
  return [...merged.values()].sort(
    (a, b) =>
      a.timestamp - b.timestamp || a.sensorMac.localeCompare(b.sensorMac),
  );
}

function combine(
  a: AggregatedDataRow,
  b: AggregatedDataRow,
): AggregatedDataRow {
  const n = a.dataPoints + b.dataPoints;
  const weighted = (x: number | null, y: number | null): number | null => {
    if (x === null || y === null) {
      return x ?? y;
    }
    return round2((x * a.dataPoints + y * b.dataPoints) / n);
  };
  const pick = (
    x: number | null,
    y: number | null,
    f: (...values: number[]) => number,
  ): number | null => (x === null || y === null ? (x ?? y) : f(x, y));
  return {
    sensorMac: a.sensorMac,
    timestamp: a.timestamp,
    avgTemperature: weighted(a.avgTemperature, b.avgTemperature)!,
    minTemperature: Math.min(a.minTemperature, b.minTemperature),
    maxTemperature: Math.max(a.maxTemperature, b.maxTemperature),
    avgHumidity: weighted(a.avgHumidity, b.avgHumidity),
    minHumidity: pick(a.minHumidity, b.minHumidity, Math.min),
    maxHumidity: pick(a.maxHumidity, b.maxHumidity, Math.max),
    ...combineAir(a.air, b.air, weighted),
    ...combineStats(a.stats, b.stats, weighted),
    dataPoints: n,
  };
}

// Peaks stay peaks; the averages are weighted by each part's readings,
// which is close enough where only some of them carried the value.
function combineStats(
  a: BucketStats | undefined,
  b: BucketStats | undefined,
  weighted: (x: number | null, y: number | null) => number | null,
): { stats?: BucketStats } {
  if (!a && !b) {
    return {};
  }
  const stats: BucketStats = {};
  for (const [name, kind] of BUCKET_STATS) {
    const x = a?.[name] ?? null;
    const y = b?.[name] ?? null;
    const value =
      x === null || y === null
        ? (x ?? y)
        : kind === "min"
          ? Math.min(x, y)
          : kind === "max"
            ? Math.max(x, y)
            : weighted(x, y);
    if (value !== null) {
      stats[name] = value;
    }
  }
  return { stats };
}

function combineAir(
  a: AirAverages | undefined,
  b: AirAverages | undefined,
  weighted: (x: number | null, y: number | null) => number | null,
): { air?: AirAverages } {
  if (!a && !b) {
    return {};
  }
  const air: AirAverages = {};
  for (const field of AIR_QUALITY_NUMBERS) {
    const value = weighted(a?.[field] ?? null, b?.[field] ?? null);
    if (value !== null) {
      air[field] = value;
    }
  }
  return { air };
}

// The 15-minute slots with readings in [from, to), for the sensors asked.
export function coverageQuery({
  from,
  to,
  sensors,
}: CoverageRequest): Record<string, unknown> {
  return {
    size: 0,
    query: {
      bool: {
        filter: [timestampRange(from, to), { terms: { sensorMac: sensors } }],
      },
    },
    aggs: {
      sensors: {
        terms: { field: "sensorMac", size: MAX_SENSORS },
        aggs: {
          slots: {
            date_histogram: {
              field: "timestamp",
              fixed_interval: `${SLOT_SECONDS}s`,
            },
          },
        },
      },
    },
  };
}

export function parseCoverage(body: any): Record<string, SlotRange[]> {
  const covered: Record<string, SlotRange[]> = {};
  for (const sensor of body?.aggregations?.sensors?.buckets ?? []) {
    covered[String(sensor.key)] = slotRanges(
      (sensor?.slots?.buckets ?? [])
        .filter((slot: any) => slot.doc_count)
        .map((slot: any) => Math.floor(Number(slot.key) / 1000)),
    );
  }
  return covered;
}

// The latest reading of every sensor that sent readings since `from`, in one
// request: a `terms` bucket per sensor with its newest document (`top_hits`).
export function latestReadingsQuery(from: number): Record<string, unknown> {
  return {
    size: 0,
    query: timestampRange(from),
    aggs: {
      sensors: {
        terms: { field: "sensorMac", size: MAX_SENSORS },
        aggs: { latest: { top_hits: newestFirst } },
      },
    },
  };
}

export function parseLatestReadings(
  body: any,
  nowSeconds: number,
): LatestSensorReading[] {
  return (body?.aggregations?.sensors?.buckets ?? []).flatMap((bucket: any) => {
    const reading = parseNewestReading(bucket.latest, nowSeconds);
    return reading ? [reading] : [];
  });
}

// The sensors in the rollup index, before `to`.
export function rolledUpSensorsQuery(to: number): Record<string, unknown> {
  return {
    size: 0,
    query: timestampRange(0, to),
    aggs: { sensors: { terms: { field: "sensorMac", size: MAX_SENSORS } } },
  };
}

export function parseSensorKeys(body: any): string[] {
  return (body?.aggregations?.sensors?.buckets ?? []).map((bucket: any) =>
    String(bucket.key),
  );
}

// For sensors that sent nothing since the rollups end: each one's newest
// day with readings in the rollup index, before `to`.
export function lastDayQuery(
  macs: string[],
  to: number,
): Record<string, unknown> {
  return {
    size: 0,
    query: {
      bool: {
        filter: [timestampRange(0, to), { terms: { sensorMac: macs } }],
      },
    },
    aggs: {
      sensors: {
        terms: { field: "sensorMac", size: MAX_SENSORS },
        aggs: {
          days: {
            date_histogram: { field: "timestamp", fixed_interval: "1d" },
          },
        },
      },
    },
  };
}

export function parseLastDay(
  body: any,
): { sensorMac: string; since: number }[] {
  return (body?.aggregations?.sensors?.buckets ?? []).flatMap((sensor: any) => {
    const days = (sensor?.days?.buckets ?? []).filter((d: any) => d.doc_count);
    const last = days[days.length - 1];
    return last
      ? [
          {
            sensorMac: String(sensor.key),
            since: Math.floor(Number(last.key) / 1000),
          },
        ]
      : [];
  });
}

export function newestReadingQuery(
  sensorMac: string,
  sinceSeconds: number,
): Record<string, unknown> {
  return {
    ...newestFirst,
    query: {
      bool: {
        filter: [{ term: { sensorMac } }, timestampRange(sinceSeconds)],
      },
    },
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
    ...airFields(source),
    // Only readings stored since these were kept have them.
    ...(typeof source.rssi === "number" ? { rssi: source.rssi } : {}),
    ...(typeof source.source === "string" ? { source: source.source } : {}),
    secondsAgo: nowSeconds - source.timestamp,
  };
}

// A Ruuvi Air's fields, only when the reading has any: a RuuviTag's
// reading keeps its shape.
function airFields(source: any) {
  if (
    !AIR_QUALITY_NUMBERS.some((f) => f in source) &&
    !("calibrating" in source)
  ) {
    return {};
  }
  return {
    ...Object.fromEntries(
      AIR_QUALITY_NUMBERS.map((f) => [f, numberOrNull(source[f])]),
    ),
    calibrating:
      typeof source.calibrating === "boolean" ? source.calibrating : null,
  };
}

// One `_msearch` body (NDJSON) asking for each sensor's newest reading in
// `index` since the given time.
export function newestReadingsBody(
  index: string,
  sensors: { sensorMac: string; since: number }[],
): string {
  return (
    sensors
      .flatMap(({ sensorMac, since }) => [
        JSON.stringify({ index }),
        JSON.stringify(newestReadingQuery(sensorMac, since)),
      ])
      .join("\n") + "\n"
  );
}

// `_msearch` answers one response per search, in order; a failed one (such
// as a missing index) has no hits and is left out.
export function parseNewestReadings(
  body: any,
  nowSeconds: number,
): LatestSensorReading[] {
  return (body?.responses ?? []).flatMap((response: any) => {
    const reading = parseNewestReading(response, nowSeconds);
    return reading ? [reading] : [];
  });
}
