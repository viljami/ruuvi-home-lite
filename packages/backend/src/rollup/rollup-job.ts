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

export function rollupJobBody(
  sourceIndex: string,
  targetIndex: string,
  nowSeconds: number,
  delaySeconds: number = ROLLUP_DELAY_SECONDS,
): Record<string, unknown> {
  const stats = ["min", "max", "avg"].map((m) => ({ [m]: {} }));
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
      metrics: [
        { source_field: "temperature", metrics: stats },
        { source_field: "humidity", metrics: stats },
        ...AIR_QUALITY_NUMBERS.map((field) => ({
          source_field: field,
          metrics: [{ avg: {} }],
        })),
      ],
    },
  };
}

// Whether a job (`GET _plugins/_rollup/jobs/{id}`) rolls up every field
// that rollupJobBody asks for. A job from before the Ruuvi Air values
// does not, and a search for them on its index would fail.
export function rollsUpAllFields(job: any): boolean {
  const fields = new Set(
    (job?.rollup?.metrics ?? []).map((m: any) => m?.source_field),
  );
  return AIR_QUALITY_NUMBERS.every((field) => fields.has(field));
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
