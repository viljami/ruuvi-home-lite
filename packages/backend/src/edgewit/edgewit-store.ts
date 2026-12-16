import type { ExtendedSensorReading } from "@ruuvi-home/shared";
import type { TimeRange } from "@ruuvi-home/shared";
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

export interface EdgewitStoreOptions {
  readingsPrefix: string;
  now?: () => number; // epoch seconds, for tests
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

// Edgewit holds only data rebuilt from the JetStream stream: delete its
// indices and replay the stream to rebuild it (see cli/reindex.ts).
export class EdgewitStore implements ReadingStore {
  private readonly now: () => number;
  // Readings indices known to exist, so writes skip the existence check.
  private readonly knownIndices = new Set<string>();

  constructor(
    private readonly client: EdgewitClient,
    private readonly options: EdgewitStoreOptions,
  ) {
    this.now = options.now ?? nowSeconds;
  }

  // Creates this and next month's readings indices if missing, so a month
  // boundary never waits on index creation. Safe to call repeatedly.
  async ensureIndices(): Promise<void> {
    for (const name of indicesToEnsure(
      this.options.readingsPrefix,
      this.now(),
    )) {
      await this.ensureIndex(name);
    }
  }

  private async ensureIndex(name: string): Promise<void> {
    if (this.knownIndices.has(name)) {
      return;
    }
    const exists = await this.client.send("HEAD", `/${name}`);
    if (exists.status !== 200) {
      // A concurrent creator may win the race; that is fine.
      await this.client.expect("PUT", `/${name}`, READINGS_INDEX_BODY, [400]);
    }
    this.knownIndices.add(name);
  }

  // Writes readings; one result per reading, in order. Creates the monthly
  // index of each reading first: a replay writes into past months.
  async writeReadings(
    readings: ExtendedSensorReading[],
  ): Promise<BulkItemResult[]> {
    if (readings.length === 0) {
      return [];
    }
    const months = new Set(
      readings.map((r) =>
        readingsIndexName(this.options.readingsPrefix, r.timestamp),
      ),
    );
    for (const name of months) {
      await this.ensureIndex(name);
    }
    const response = await this.client.expect(
      "POST",
      "/_bulk",
      bulkBody(this.options.readingsPrefix, readings),
    );
    const results = parseBulkResponse(response.body, readings.length);
    if (results.some((r) => r.reason?.includes("index_not_found"))) {
      this.knownIndices.clear(); // deleted under us; check again next time
    }
    return results;
  }

  // Deletes whole monthly indices older than the retention window.
  async deleteExpiredIndices(retentionMonths: number): Promise<string[]> {
    const expired = indicesPastRetention(
      this.options.readingsPrefix,
      await this.readingsIndices(),
      this.now(),
      retentionMonths,
    );
    await this.deleteIndices(expired);
    return expired;
  }

  // Deletes every readings index, before a replay of the stream rebuilds them.
  async deleteAllReadingsIndices(): Promise<string[]> {
    const all = await this.readingsIndices();
    await this.deleteIndices(all);
    return all;
  }

  private async readingsIndices(): Promise<string[]> {
    const pattern = readingsPattern(this.options.readingsPrefix);
    const response = await this.client.expect(
      "GET",
      `/_cat/indices/${pattern}?format=json`,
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
    const response = await this.search(aggregatedQuery(range));
    return parseAggregated(response.body);
  }

  async getRecentBuckets(range: TimeRange): Promise<AggregatedDataRow[]> {
    const since = previousBucketStart(range, this.now());
    const response = await this.search(aggregatedQuery(range, since));
    return parseAggregated(response.body);
  }

  async getLatestSensorReadings(): Promise<LatestSensorReading[]> {
    const sensors = parseKnownSensors(
      (await this.search(knownSensorsQuery())).body,
    );
    const now = this.now();
    const readings = await Promise.all(
      sensors.map(async (mac) =>
        parseNewestReading(
          (await this.search(newestReadingQuery(mac))).body,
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

  private search(body: unknown) {
    const pattern = readingsPattern(this.options.readingsPrefix);
    return this.client.expect("POST", `/${pattern}/_search`, body);
  }
}
