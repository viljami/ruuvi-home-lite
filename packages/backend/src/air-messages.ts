import {
  BUCKET_SECONDS,
  type AirHistoryMessage,
  type AirPoint,
} from "@ruuvi-home/shared";
import type { MessageServer } from "./sensor-messages.js";

// The dashboard's question about one sensor's air: its hourly air quality
// scores for the last week, for the time spent in each grade per day.

export interface AirHistorySource {
  getAggregatedHistoricalData(timeRange: string): Promise<
    {
      sensorMac: string;
      timestamp: number;
      stats?: { airScore?: number };
    }[]
  >;
}

const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;

export async function airHistory(
  source: AirHistorySource,
  sensorMac: string,
): Promise<AirHistoryMessage> {
  const rows = await source.getAggregatedHistoricalData("week");
  const points: AirPoint[] = rows.flatMap((row) =>
    row.sensorMac === sensorMac && typeof row.stats?.airScore === "number"
      ? [{ timestamp: row.timestamp, score: row.stats.airScore }]
      : [],
  );
  return {
    type: "airHistory",
    sensorMac,
    bucketSeconds: BUCKET_SECONDS.week,
    points,
  };
}

// One week's query serves every question asked within a minute.
const CACHE_MS = 60_000;

function cached(source: AirHistorySource): AirHistorySource {
  let at = 0;
  let rows: ReturnType<AirHistorySource["getAggregatedHistoricalData"]>;
  return {
    getAggregatedHistoricalData: (range) => {
      if (Date.now() - at > CACHE_MS) {
        at = Date.now();
        rows = source.getAggregatedHistoricalData(range);
        rows.catch(() => (at = 0));
      }
      return rows;
    },
  };
}

export function registerAirMessages(
  server: MessageServer,
  uncached: AirHistorySource,
): void {
  const source = cached(uncached);
  server.addHandler("getAirHistory", async (request, reply) => {
    const sensorMac =
      typeof request.sensorMac === "string"
        ? request.sensorMac.toLowerCase()
        : "";
    if (!MAC.test(sensorMac)) return;
    try {
      reply(await airHistory(source, sensorMac));
    } catch (error) {
      console.error("Error getting air history:", error);
    }
  });
}
