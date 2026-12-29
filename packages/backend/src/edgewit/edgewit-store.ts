import type {
  ExtendedSensorReading,
  SensorFacts,
  TimeRange,
} from "@ruuvi-home/shared";
import { healthQuery, parseHealthFacts } from "../health/health-query.js";
import {
  parseTimeRange,
  previousBucketStart,
  rangeSeconds,
  type AggregatedDataRow,
  type LatestSensorReading,
  type ReadingStore,
} from "../sensor-store.js";
import { EdgewitClient } from "./client.js";
import type { CoverageRequest, SlotRange } from "../coverage.js";
import {
  bulkBody,
  parseBulkResponse,
  type BulkAction,
  type BulkItemResult,
} from "./bulk.js";
import {
  DAY,
  readingsIndexBody,
  readingsMappingUpdate,
  retentionSettings,
} from "./readings-index.js";
import {
  aggregatedQuery,
  coverageQuery,
  lastDayQuery,
  mergeRows,
  latestReadingsQuery,
  newestReadingsBody,
  parseAggregated,
  parseCoverage,
  parseLastDay,
  parseLatestReadings,
  parseNewestReadings,
  parseSensorKeys,
  rolledUpSensorsQuery,
} from "./queries.js";
import {
  ROLLUP_DELAY_SECONDS,
  ROLLUP_RANGES,
  parseExplain,
  rollupJobBody,
  rollsUpAllFields,
  type RollupState,
} from "../rollup/rollup-job.js";

export interface EdgewitStoreOptions {
  readingsIndex: string;
  hourlyIndex: string; // the rollup job's target; the job has the same name
  retentionDays: number;
  rollupDelaySeconds?: number; // for tests
  now?: () => number; // epoch seconds, for tests
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

// While the rollups are being built, the latest-readings list looks this far
// back in the readings instead.
const RECENT_SENSORS_SECONDS = 7 * DAY;

// Edgewit holds only data rebuilt from the JetStream stream: every reading in
// one index that expires by `index.data.retention`, and an Edgewit rollup job
// that keeps hourly summaries of it. Delete both and replay the stream to
// rebuild (see reindex.ts).
export class EdgewitStore implements ReadingStore {
  private readonly now: () => number;

  constructor(
    private readonly client: EdgewitClient,
    private readonly options: EdgewitStoreOptions,
  ) {
    this.now = options.now ?? nowSeconds;
  }

  // Creates the readings index if missing, else applies the configured
  // retention and adds fields newer than the index. Safe to call repeatedly.
  // True when the index was missing: an empty Edgewit (a first start, or a
  // new data volume) that the stream must fill.
  async ensureIndices(): Promise<boolean> {
    const { readingsIndex, retentionDays } = this.options;
    const exists = await this.client.send("HEAD", `/${readingsIndex}`);
    if (exists.status === 200) {
      await this.client.expect(
        "PUT",
        `/${readingsIndex}/_settings`,
        retentionSettings(retentionDays),
      );
      await this.client.expect(
        "PUT",
        `/${readingsIndex}/_mapping`,
        readingsMappingUpdate(),
      );
      return false;
    }
    // A concurrent creator may win the race; that is fine.
    await this.client.expect(
      "PUT",
      `/${readingsIndex}`,
      readingsIndexBody(retentionDays),
      [400],
    );
    return true;
  }

  // Writes readings; one result per reading, in order.
  // `action` "index" writes a reading that is already stored again.
  async writeReadings(
    readings: ExtendedSensorReading[],
    action: BulkAction = "create",
  ): Promise<BulkItemResult[]> {
    if (readings.length === 0) {
      return [];
    }
    const response = await this.client.expect(
      "POST",
      "/_bulk",
      bulkBody(this.options.readingsIndex, readings, action),
    );
    return parseBulkResponse(response.body, readings.length);
  }

  private get jobPath(): string {
    return `/_plugins/_rollup/jobs/${this.options.hourlyIndex}`;
  }

  // The rollup job's progress; a missing job has no watermark. `current`
  // says the job rolls up every field the views ask for.
  async rollupState(): Promise<
    RollupState & { exists: boolean; current: boolean }
  > {
    const job = await this.client.send("GET", this.jobPath);
    if (job.status === 404) {
      return {
        exists: false,
        current: false,
        watermark: null,
        status: null,
        failureReason: null,
      };
    }
    const explain = await this.client.expect("GET", `${this.jobPath}/_explain`);
    return {
      exists: true,
      current: rollsUpAllFields(job.body),
      ...parseExplain(explain.body, this.options.hourlyIndex),
    };
  }

  // Creates the rollup job; an existing one (409) is kept.
  async createRollupJob(): Promise<void> {
    const { readingsIndex, hourlyIndex, rollupDelaySeconds } = this.options;
    await this.client.expect(
      "PUT",
      this.jobPath,
      rollupJobBody(
        readingsIndex,
        hourlyIndex,
        this.now(),
        rollupDelaySeconds ?? ROLLUP_DELAY_SECONDS,
      ),
      [409],
    );
  }

  // Lets the hourly summaries expire like the readings. The job's target is
  // created by its first run ("missing" until then); one created before
  // Edgewit 2.0.0 has no timestamp field and refuses a retention.
  async applyRollupRetention(): Promise<"applied" | "missing" | "refused"> {
    const { hourlyIndex, retentionDays } = this.options;
    const response = await this.client.expect(
      "PUT",
      `/${hourlyIndex}/_settings`,
      retentionSettings(retentionDays),
      [400, 404],
    );
    return response.status === 404
      ? "missing"
      : response.status === 400
        ? "refused"
        : "applied";
  }

  // Runs a failed job again.
  async restartRollupJob(): Promise<void> {
    await this.client.expect("POST", `${this.jobPath}/_start`);
  }

  // Deletes the rollup job and its index, so a new job rolls up everything.
  async deleteRollups(): Promise<string[]> {
    await this.client.expect("DELETE", this.jobPath, undefined, [404]);
    return this.deleteIndices([this.options.hourlyIndex]);
  }

  // Deletes everything Edgewit holds for Ruuvi Home Lite, before a replay
  // of the stream rebuilds it: the rollups, the readings, and the monthly
  // indices of earlier versions (`<index>-YYYY.MM`).
  async deleteAllIndices(): Promise<string[]> {
    const { readingsIndex } = this.options;
    return [
      ...(await this.deleteRollups()),
      ...(await this.deleteIndices([
        readingsIndex,
        ...(await this.legacyIndices()),
      ])),
    ];
  }

  // Monthly indices of earlier versions; their readings need a replay.
  async legacyIndices(): Promise<string[]> {
    const { readingsIndex, hourlyIndex } = this.options;
    const response = await this.client.expect(
      "GET",
      `/_cat/indices/${readingsIndex}-*,${hourlyIndex}-*?format=json`,
    );
    return (response.body ?? []).map((row: any) => String(row.index));
  }

  // The names of the indices that existed and are now gone.
  private async deleteIndices(names: string[]): Promise<string[]> {
    const deleted: string[] = [];
    for (const name of names) {
      const response = await this.client.expect(
        "DELETE",
        `/${name}`,
        undefined,
        [404],
      );
      if (response.status !== 404) {
        deleted.push(name);
      }
    }
    return deleted;
  }

  async getAggregatedHistoricalData(
    timeRange: string,
  ): Promise<AggregatedDataRow[]> {
    const range = parseTimeRange(timeRange);
    if (!range) {
      throw new Error("Invalid time range specified");
    }
    return this.buckets(range, this.now() - rangeSeconds(range));
  }

  async getRecentBuckets(range: TimeRange): Promise<AggregatedDataRow[]> {
    return this.buckets(range, previousBucketStart(range, this.now()));
  }

  // Hour and day views aggregate every reading. Longer views read the
  // rollups up to their watermark and the readings after it, and join the
  // bucket that straddles it.
  private async buckets(
    range: TimeRange,
    from: number,
  ): Promise<AggregatedDataRow[]> {
    const { readingsIndex, hourlyIndex } = this.options;
    const rollups = ROLLUP_RANGES.has(range) ? await this.rollupState() : null;
    // Rollups made before the Air values cannot answer the query.
    const watermark = rollups?.current ? rollups.watermark : null;
    if (watermark === null || watermark <= from) {
      return parseAggregated(
        (await this.search(readingsIndex, aggregatedQuery(range, from))).body,
      );
    }
    const [rolledUp, recent] = await Promise.all([
      this.search(hourlyIndex, aggregatedQuery(range, from, watermark)),
      this.search(readingsIndex, aggregatedQuery(range, watermark)),
    ]);
    return mergeRows([
      ...parseAggregated(rolledUp.body),
      ...parseAggregated(recent.body),
    ]);
  }

  // What the gateway heard of each sensor in the last day (health/).
  async healthFacts(now: number): Promise<SensorFacts[]> {
    const { readingsIndex } = this.options;
    return parseHealthFacts(
      (await this.search(readingsIndex, healthQuery(now))).body,
      now,
    );
  }

  // Which 15-minute slots hold readings (see coverage.ts).
  async coveredSlots(
    request: CoverageRequest,
  ): Promise<Record<string, SlotRange[]>> {
    const { readingsIndex } = this.options;
    return parseCoverage(
      (await this.search(readingsIndex, coverageQuery(request))).body,
    );
  }

  // Every sensor within retention: those with readings since the rollups'
  // watermark from the readings, the rest from the rollups.
  async getLatestSensorReadings(): Promise<LatestSensorReading[]> {
    const { readingsIndex, hourlyIndex } = this.options;
    const now = this.now();
    const { watermark } = await this.rollupState();
    const recentFrom = Math.max(watermark ?? 0, now - RECENT_SENSORS_SECONDS);
    const readings = parseLatestReadings(
      (await this.search(readingsIndex, latestReadingsQuery(recentFrom))).body,
      now,
    );
    if (watermark !== null) {
      const known = new Set(readings.map((r) => r.sensorMac));
      const quiet = parseSensorKeys(
        (await this.search(hourlyIndex, rolledUpSensorsQuery(watermark))).body,
      ).filter((mac) => !known.has(mac));
      if (quiet.length > 0) {
        const lastDays = parseLastDay(
          (await this.search(hourlyIndex, lastDayQuery(quiet, watermark))).body,
        );
        if (lastDays.length > 0) {
          const newest = await this.client.expect(
            "POST",
            "/_msearch",
            newestReadingsBody(readingsIndex, lastDays),
          );
          readings.push(...parseNewestReadings(newest.body, now));
        }
      }
    }
    return readings.sort((a, b) => a.sensorMac.localeCompare(b.sensorMac));
  }

  async isHealthy(): Promise<boolean> {
    try {
      const response = await this.client.send("GET", "/_cluster/health");
      return response.status === 200 && response.body?.status !== "red";
    } catch {
      return false;
    }
  }

  // A missing index (no rollups yet) answers no hits.
  private async search(index: string, body: unknown) {
    const response = await this.client.expect(
      "POST",
      `/${index}/_search`,
      body,
      [404],
    );
    return response.status === 404 ? { ...response, body: {} } : response;
  }
}
