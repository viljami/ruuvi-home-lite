import type { ExtendedSensorReading, SensorName } from "@ruuvi-home/shared";
import type { TimeRange } from "@ruuvi-home/shared";
import {
  parseTimeRange,
  previousBucketStart,
  type AggregatedDataRow,
  type LatestSensorReading,
  type SensorStore,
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
  SENSOR_NAMES_INDEX_BODY,
  aggregatedQuery,
  knownSensorsQuery,
  newestReadingQuery,
  parseAggregated,
  parseKnownSensors,
  parseNewestReading,
  parseSensorNames,
  sensorNamesQuery,
  setSensorNameUpdate,
} from "./queries.js";

export interface EdgewitStoreOptions {
  readingsPrefix: string;
  sensorNamesIndex: string;
  now?: () => number; // epoch seconds, for tests
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

export class EdgewitStore implements SensorStore {
  private readonly now: () => number;

  constructor(
    private readonly client: EdgewitClient,
    private readonly options: EdgewitStoreOptions,
  ) {
    this.now = options.now ?? nowSeconds;
  }

  // Creates the sensor-names index and this and next month's readings
  // indices if missing. Safe to call repeatedly.
  async ensureIndices(): Promise<void> {
    await this.ensureIndex(
      this.options.sensorNamesIndex,
      SENSOR_NAMES_INDEX_BODY,
    );
    for (const name of indicesToEnsure(
      this.options.readingsPrefix,
      this.now(),
    )) {
      await this.ensureIndex(name, READINGS_INDEX_BODY);
    }
  }

  // For backfills that write into past months.
  async ensureReadingsIndexFor(epochSeconds: number): Promise<void> {
    await this.ensureIndex(
      readingsIndexName(this.options.readingsPrefix, epochSeconds),
      READINGS_INDEX_BODY,
    );
  }

  private async ensureIndex(name: string, body: unknown): Promise<void> {
    const exists = await this.client.send("HEAD", `/${name}`);
    if (exists.status === 200) {
      return;
    }
    // A concurrent creator may win the race; that is fine.
    await this.client.expect("PUT", `/${name}`, body, [400]);
  }

  // Writes readings; one result per reading, in order.
  async writeReadings(
    readings: ExtendedSensorReading[],
  ): Promise<BulkItemResult[]> {
    if (readings.length === 0) {
      return [];
    }
    const response = await this.client.expect(
      "POST",
      "/_bulk",
      bulkBody(this.options.readingsPrefix, readings),
    );
    return parseBulkResponse(response.body, readings.length);
  }

  // Deletes whole monthly indices older than the retention window.
  async deleteExpiredIndices(retentionMonths: number): Promise<string[]> {
    const pattern = readingsPattern(this.options.readingsPrefix);
    const response = await this.client.expect(
      "GET",
      `/_cat/indices/${pattern}?format=json`,
    );
    const existing = (response.body ?? []).map((row: any) => String(row.index));
    const expired = indicesPastRetention(
      this.options.readingsPrefix,
      existing,
      this.now(),
      retentionMonths,
    );
    for (const name of expired) {
      await this.client.expect("DELETE", `/${name}`);
    }
    return expired;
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

  async getSensorNames(): Promise<SensorName[]> {
    const response = await this.client.expect(
      "POST",
      `/${this.options.sensorNamesIndex}/_search`,
      sensorNamesQuery(),
    );
    return parseSensorNames(response.body);
  }

  async setSensorName(sensorMac: string, customName: string): Promise<void> {
    await this.client.expect(
      "POST",
      `/${this.options.sensorNamesIndex}/_update/${encodeURIComponent(sensorMac)}?refresh=true`,
      setSensorNameUpdate(sensorMac, customName, this.now()),
    );
  }

  async deleteSensorName(sensorMac: string): Promise<void> {
    await this.client.expect(
      "DELETE",
      `/${this.options.sensorNamesIndex}/_doc/${encodeURIComponent(sensorMac)}?refresh=true`,
      undefined,
      [404],
    );
  }

  async isHealthy(): Promise<boolean> {
    try {
      const response = await this.client.send("GET", "/_cluster/health");
      return response.status === 200 && response.body?.status !== "red";
    } catch {
      return false;
    }
  }

  close(): void {
    // HTTP client keeps no connection state to close.
  }

  private search(body: unknown) {
    const pattern = readingsPattern(this.options.readingsPrefix);
    return this.client.expect("POST", `/${pattern}/_search`, body);
  }
}
