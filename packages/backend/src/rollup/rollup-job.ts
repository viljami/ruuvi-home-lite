import { AIR_QUALITY_NUMBERS, type TimeRange } from "@ruuvi-home/shared";

// The hourly rollups are an Edgewit index rollup job (OpenSearch's
// `_plugins/_rollup`, ADR 0013 in Edgewit): one summary document per sensor
// per hour with the minimum, maximum and average of temperature and
// humidity, and the average of each Ruuvi Air value. Searches on the rollup index are answered from the summaries, so
// the week, month and year views read ~168, ~720 and ~8760 documents per
// sensor instead of millions. Pure functions, no I/O.

export const HOUR = 3600;

// Views that read the rollups; hour and day read every reading.
export const ROLLUP_RANGES: ReadonlySet<TimeRange> = new Set([
  "week",
  "month",
  "year",
]);

// A continuous job rolls up an hour only once it ended this long ago, and
// never looks at it again. A reading stored later than that (ingest stalled
// for longer, or a replay) is late and makes the backend rebuild the
// rollups. The views read the readings newer than the rollups directly, so
// this costs a few hundred thousand readings per long-view query.
export const ROLLUP_DELAY_SECONDS = 6 * HOUR;

const SCHEDULE_MINUTES = 1;

export type RollupKind = "min" | "max" | "avg";

// What an hourly summary keeps of each field. The bucket queries
// (edgewit/queries.ts) may ask the rollup index for these and nothing else.
export function rollupMetrics(): { field: string; kinds: RollupKind[] }[] {
  const all: RollupKind[] = ["min", "max", "avg"];
  const peaks = new Set<string>(["co2", "pm25"]);
  return [
    { field: "temperature", kinds: all },
    { field: "humidity", kinds: all },
    ...AIR_QUALITY_NUMBERS.map((field) => ({
      field: field as string,
      kinds: (peaks.has(field) ? ["avg", "max"] : ["avg"]) as RollupKind[],
    })),
    { field: "airScore", kinds: ["avg", "min"] },
    { field: "batteryVoltage", kinds: ["avg"] },
    { field: "rssi", kinds: ["avg"] },
    { field: "dewPoint", kinds: ["avg"] },
    { field: "absoluteHumidity", kinds: ["avg"] },
  ];
}

export function rollupJobBody(
  sourceIndex: string,
  targetIndex: string,
  nowSeconds: number,
  delaySeconds: number = ROLLUP_DELAY_SECONDS,
): Record<string, unknown> {
  return {
    rollup: {
      enabled: true,
      // Edgewit runs a job at start_time plus whole periods: starting one
      // period minus a few seconds ago runs it right away.
      schedule: {
        interval: {
          period: SCHEDULE_MINUTES,
          unit: "Minutes",
          start_time: (nowSeconds - SCHEDULE_MINUTES * 60 + 2) * 1000,
        },
      },
      description: "Ruuvi Home Lite: hourly readings per sensor",
      source_index: sourceIndex,
      target_index: targetIndex,
      page_size: 1000,
      delay: delaySeconds * 1000,
      continuous: true,
      dimensions: [
        { date_histogram: { source_field: "timestamp", fixed_interval: "1h" } },
        { terms: { source_field: "sensorMac" } },
      ],
      metrics: rollupMetrics().map(({ field, kinds }) => ({
        source_field: field,
        metrics: kinds.map((kind) => ({ [kind]: {} })),
      })),
    },
  };
}

// Whether a job (`GET _plugins/_rollup/jobs/{id}`) keeps every metric that
// rollupJobBody asks for. A job from an earlier version does not, and a
// search for a metric it lacks would fail on its index.
export function rollsUpAllFields(job: any): boolean {
  const kept = new Set<string>();
  for (const metric of job?.rollup?.metrics ?? []) {
    for (const kind of metric?.metrics ?? []) {
      for (const name of Object.keys(kind ?? {})) {
        kept.add(`${metric?.source_field}.${name}`);
      }
    }
  }
  return rollupMetrics().every(({ field, kinds }) =>
    kinds.every((kind) => kept.has(`${field}.${kind}`)),
  );
}

export interface RollupState {
  // Epoch seconds: the rollups cover every hour before this one.
  watermark: number | null;
  status: string | null;
  failureReason: string | null;
}

// `GET _plugins/_rollup/jobs/{id}/_explain`. The watermark is null until a
// run has rolled up an hour, and for a job that does not exist.
export function parseExplain(body: any, jobId: string): RollupState {
  const metadata = body?.[jobId]?.rollup_metadata;
  const start = metadata?.continuous?.next_window_start_time;
  return {
    watermark: typeof start === "number" ? Math.floor(start / 1000) : null,
    status: metadata?.status ?? null,
    failureReason: metadata?.failure_reason ?? null,
  };
}
