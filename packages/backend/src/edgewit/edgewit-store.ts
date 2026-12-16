import type { ExtendedSensorReading, TimeRange } from "@ruuvi-home/shared";
import {
  parseTimeRange,
  previousBucketStart,
  type AggregatedDataRow,
  type LatestSensorReading,
  type ReadingStore,
} from "../sensor-store.js";
import { EdgewitClient } from "./client.js";
import { bulkBody, parseBulkResponse, type BulkItemResult } from "./bulk.js";
import {
  READINGS_INDEX_BODY,
  indicesPastRetention,
  indicesToEnsure,
  readingsIndexName,
  readingsPattern,
} from "./readings-index.js";
import {
  aggregatedQuery,
  knownSensorsQuery,
  newestReadingQuery,
  parseAggregated,
  parseKnownSensors,
  parseNewestReading,
} from "./queries.js";
import {
  HOURLY_INDEX_BODY,
  ROLLUP_RANGES,
  hourCountsQuery,
  hourlyAggregatedQuery,
  hourlyBulkBody,
  parseHourCounts,
  parseHourlyAggregated,
  parseRollupSource,
  rollupSourceQuery,
} from "../rollup/hourly-queries.js";

export interface EdgewitStoreOptions {
  readingsPrefix: string;
  hourlyPrefix: string;
  now?: () => number; // epoch seconds, for tests
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

// Edgewit holds only data rebuilt from the JetStream stream: every reading
// in `<readingsPrefix>-YYYY.MM`, and hourly rollups of them in
// `<hourlyPrefix>-YYYY.MM`. Delete both and replay the stream to rebuild
// (see reindex.ts).
export class EdgewitStore implements ReadingStore {
  private readonly now: () => number;
  // Monthly indices known to exist, so writes skip the existence check.
  private readonly knownIndices = new Set<string>();

  constructor(
    private readonly client: EdgewitClient,
    private readonly options: EdgewitStoreOptions,
  ) {
    this.now = options.now ?? nowSeconds;
  }

  // Creates this and next month's indices if missing, so a month boundary
  // never waits on index creation. Safe to call repeatedly.
  async ensureIndices(): Promise<void> {
    const now = this.now();
    for (const name of indicesToEnsure(this.options.readingsPrefix, now)) {
      await this.ensureIndex(name, READINGS_INDEX_BODY);
    }
    for (const name of indicesToEnsure(this.options.hourlyPrefix, now)) {
      await this.ensureIndex(name, HOURLY_INDEX_BODY);
    }
  }

  private async ensureIndex(name: string, body: unknown): Promise<void> {
    if (this.knownIndices.has(name)) {
      return;
    }
    const exists = await this.client.send("HEAD", `/${name}`);
    if (exists.status !== 200) {
      // A concurrent creator may win the race; that is fine.
      await this.client.expect("PUT", `/${name}`, body, [400]);
    }
    this.knownIndices.add(name);
  }

  // Creates the monthly index of each timestamp first: a replay writes into
  // past months.
  private async ensureMonths(
    prefix: string,
    body: unknown,
    timestamps: number[],
  ): Promise<void> {
    const names = new Set(timestamps.map((t) => readingsIndexName(prefix, t)));
    for (const name of names) {
      await this.ensureIndex(name, body);
    }
  }

  private async bulk(
    lines: string,
    items: number,
    path: string = "/_bulk",
  ): Promise<BulkItemResult[]> {
    const response = await this.client.expect("POST", path, lines);
    const results = parseBulkResponse(response.body, items);
    if (results.some((r) => r.reason?.includes("index_not_found"))) {
      this.knownIndices.clear(); // deleted under us; check again next time
    }
    return results;
  }

  // Writes readings; one result per reading, in order.
  async writeReadings(
    readings: ExtendedSensorReading[],
  ): Promise<BulkItemResult[]> {
    if (readings.length === 0) {
      return [];
    }
    const { readingsPrefix } = this.options;
    await this.ensureMonths(
      readingsPrefix,
      READINGS_INDEX_BODY,
      readings.map((r) => r.timestamp),
    );
    return this.bulk(bulkBody(readingsPrefix, readings), readings.length);
  }

  // Recomputes the hourly rollups of [from, to) from the readings. Returns
  // how many sensor-hours were written.
  async rollUp(from: number, to: number): Promise<number> {
    // Make readings written within the last refresh interval visible first.
    const months = new Set(
      [from, to - 1].map((t) =>
        readingsIndexName(this.options.readingsPrefix, t),
      ),
    );
    for (const name of months) {
      await this.client.expect("POST", `/${name}/_refresh`, undefined, [404]);
    }
    const response = await this.search(
      this.options.readingsPrefix,
      rollupSourceQuery(from, to),
    );
    const docs = parseRollupSource(response.body);
    if (docs.length === 0) {
      return 0;
    }
    const { hourlyPrefix } = this.options;
    await this.ensureMonths(
      hourlyPrefix,
      HOURLY_INDEX_BODY,
      docs.map((d) => d.timestamp),
    );
    // Refreshed at once, so the long views and reconcile see it immediately.
    const results = await this.bulk(
      hourlyBulkBody(hourlyPrefix, docs),
      docs.length,
      "/_bulk?refresh=true",
    );
    const failed = results.find((r) => r.outcome !== "stored");
    if (failed) {
      throw new Error(`Hourly rollup write failed: ${failed.reason}`);
    }
    return docs.length;
  }

  // Readings per hour in [from, to), from the readings or from the rollups.
  async hourCounts(
    from: number,
    to: number,
    rollup: boolean,
  ): Promise<Map<number, number>> {
    const prefix = rollup
      ? this.options.hourlyPrefix
      : this.options.readingsPrefix;
    const response = await this.search(
      prefix,
      hourCountsQuery(from, to, rollup),
    );
    return parseHourCounts(response.body, rollup);
  }

  // Deletes whole monthly indices older than the retention window.
  async deleteExpiredIndices(retentionMonths: number): Promise<string[]> {
    const expired = indicesPastRetention(
      this.options.readingsPrefix,
      await this.indices(this.options.readingsPrefix),
      this.now(),
      retentionMonths,
    ).concat(
      indicesPastRetention(
        this.options.hourlyPrefix,
        await this.indices(this.options.hourlyPrefix),
        this.now(),
        retentionMonths,
      ),
    );
    await this.deleteIndices(expired);
    return expired;
  }

  // Deletes every readings and rollup index, before a replay of the stream
  // rebuilds them.
  async deleteAllIndices(): Promise<string[]> {
    const all = [
      ...(await this.indices(this.options.readingsPrefix)),
      ...(await this.indices(this.options.hourlyPrefix)),
    ];
    await this.deleteIndices(all);
    return all;
  }

  private async indices(prefix: string): Promise<string[]> {
    const response = await this.client.expect(
      "GET",
      `/_cat/indices/${readingsPattern(prefix)}?format=json`,
    );
    return (response.body ?? []).map((row: any) => String(row.index));
  }

  private async deleteIndices(names: string[]): Promise<void> {
    for (const name of names) {
      await this.client.expect("DELETE", `/${name}`, undefined, [404]);
      this.knownIndices.delete(name);
    }
  }

  async getAggregatedHistoricalData(
    timeRange: string,
  ): Promise<AggregatedDataRow[]> {
    const range = parseTimeRange(timeRange);
    if (!range) {
      throw new Error("Invalid time range specified");
    }
    return this.buckets(range);
  }

  async getRecentBuckets(range: TimeRange): Promise<AggregatedDataRow[]> {
    return this.buckets(range, previousBucketStart(range, this.now()));
  }

  // Hour and day views aggregate every reading; longer views the rollups.
  private async buckets(
    range: TimeRange,
    since?: number,
  ): Promise<AggregatedDataRow[]> {
    if (ROLLUP_RANGES.has(range)) {
      const response = await this.search(
        this.options.hourlyPrefix,
        hourlyAggregatedQuery(range, since),
      );
      return parseHourlyAggregated(response.body);
    }
    const response = await this.search(
      this.options.readingsPrefix,
      aggregatedQuery(range, since),
    );
    return parseAggregated(response.body);
  }

  // Sensors come from the rollups, so a new sensor appears here once its
  // hour was rolled up (within seconds while the backend runs).
  async getLatestSensorReadings(): Promise<LatestSensorReading[]> {
    const { readingsPrefix, hourlyPrefix } = this.options;
    const sensors = parseKnownSensors(
      (await this.search(hourlyPrefix, knownSensorsQuery())).body,
    );
    const now = this.now();
    const readings = await Promise.all(
      sensors.map(async ({ sensorMac, since }) =>
        parseNewestReading(
          (
            await this.search(
              readingsPrefix,
              newestReadingQuery(sensorMac, since),
            )
          ).body,
          now,
        ),
      ),
    );
    return readings.filter((r): r is LatestSensorReading => r !== null);
  }

  async isHealthy(): Promise<boolean> {
    try {
      const response = await this.client.send("GET", "/_cluster/health");
      return response.status === 200 && response.body?.status !== "red";
    } catch {
      return false;
    }
  }

  private search(prefix: string, body: unknown) {
    return this.client.expect(
      "POST",
      `/${readingsPattern(prefix)}/_search`,
      body,
    );
  }
}
