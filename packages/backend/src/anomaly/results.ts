import {
  EPISODE_SCORE,
  type EventKind,
  type ScoredInterval,
} from "@ruuvi-home/shared";

// The detectors' results, as Edgewit keeps them: asked for and read.

export const RESULTS_PATH =
  "/_plugins/_anomaly_detection/detectors/results/_search";
const MAX_RESULTS = 5000;

// Every interval since `from` (seconds) that at least one detector scored
// as unusual, oldest first.
export function resultsQuery(
  detectorIds: readonly string[],
  from: number,
): Record<string, unknown> {
  return {
    size: MAX_RESULTS,
    query: {
      bool: {
        filter: [
          { terms: { detector_id: [...detectorIds] } },
          { range: { anomaly_score: { gte: EPISODE_SCORE } } },
          { range: { data_end_time: { gte: from * 1000 } } },
        ],
      },
    },
    sort: [{ data_start_time: "asc" }],
  };
}

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export function parseResults(
  body: any,
  kindOf: Readonly<Record<string, EventKind>>,
): ScoredInterval[] {
  const intervals: ScoredInterval[] = [];
  for (const hit of body?.hits?.hits ?? []) {
    const source = hit?._source ?? {};
    const kind = kindOf[String(source.detector_id)];
    const sensorMac = source.entity?.[0]?.value;
    if (
      !kind ||
      typeof sensorMac !== "string" ||
      !isNumber(source.anomaly_score) ||
      !isNumber(source.data_start_time) ||
      !isNumber(source.data_end_time)
    ) {
      continue;
    }
    intervals.push({
      kind,
      sensorMac,
      start: Math.floor(source.data_start_time / 1000),
      end: Math.floor(source.data_end_time / 1000),
      score: source.anomaly_score,
      values: (source.feature_data ?? [])
        .filter((feature: { data?: unknown }) => isNumber(feature?.data))
        .map((feature: { feature_name: string; data: number }) => ({
          name: String(feature.feature_name),
          value: Math.round(feature.data * 100) / 100,
        })),
    });
  }
  return intervals;
}

// A sensor's averages over the day before `before` (seconds): what was
// usual for it then.
export function usualQuery(
  sensorMac: string,
  fields: readonly string[],
  before: number,
): Record<string, unknown> {
  return {
    size: 0,
    query: {
      bool: {
        filter: [
          { term: { sensorMac } },
          { range: { timestamp: { gte: before - 86_400, lt: before } } },
        ],
      },
    },
    aggs: Object.fromEntries(
      fields.map((field) => [field, { avg: { field } }]),
    ),
  };
}

export function parseUsual(body: any): Record<string, number> {
  const usual: Record<string, number> = {};
  for (const [field, agg] of Object.entries(body?.aggregations ?? {})) {
    const value = (agg as { value?: unknown })?.value;
    if (isNumber(value)) usual[field] = value;
  }
  return usual;
}
