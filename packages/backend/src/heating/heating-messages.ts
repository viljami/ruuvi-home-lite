import {
  heatingReport,
  type ClimatePoint,
  type HeatingMessage,
  type HeatingReport,
} from "@ruuvi-home/shared";
import type { MessageServer } from "../sensor-messages.js";

// The dashboard's question about heating: what the rooms' readings say
// beside the outdoor sensor's (shared/heating). There is an answer only
// once a sensor is tagged outdoor; nothing is guessed from names.

export interface HeatingSource {
  getAggregatedHistoricalData(timeRange: string): Promise<
    {
      sensorMac: string;
      timestamp: number;
      avgTemperature: number;
      avgHumidity: number | null;
      air?: { co2?: number };
    }[]
  >;
}

type Tags = ReadonlyMap<string, readonly string[]>;

// The sensor that is outdoors: the first by address, when several are.
export function outdoorSensor(tags: Tags): string | null {
  return (
    [...tags]
      .filter(([, list]) => list.includes("outdoor"))
      .map(([mac]) => mac)
      .sort()[0] ?? null
  );
}

type Row = Awaited<
  ReturnType<HeatingSource["getAggregatedHistoricalData"]>
>[number];

function bySensor<T>(
  rows: readonly Row[],
  pick: (row: Row) => T | null,
): Map<string, T[]> {
  const all = new Map<string, T[]>();
  for (const row of [...rows].sort((a, b) => a.timestamp - b.timestamp)) {
    const value = pick(row);
    if (value === null) continue;
    const list = all.get(row.sensorMac) ?? [];
    list.push(value);
    all.set(row.sensorMac, list);
  }
  return all;
}

export async function buildHeatingReport(
  source: HeatingSource,
  tags: Tags,
  now: number,
): Promise<HeatingReport | null> {
  const outdoorMac = outdoorSensor(tags);
  if (!outdoorMac) return null;
  const [month, week, day] = await Promise.all([
    source.getAggregatedHistoricalData("month"),
    source.getAggregatedHistoricalData("week"),
    source.getAggregatedHistoricalData("day"),
  ]);
  const climate = (row: Row): ClimatePoint | null =>
    Number.isFinite(row.avgTemperature)
      ? {
          timestamp: row.timestamp,
          temperature: row.avgTemperature,
          humidity: row.avgHumidity,
        }
      : null;
  return heatingReport({
    now,
    outdoorMac,
    tags,
    month: bySensor(month, climate),
    week: bySensor(week, climate),
    co2: bySensor(day, (row) =>
      typeof row.air?.co2 === "number"
        ? { timestamp: row.timestamp, value: row.air.co2 }
        : null,
    ),
  });
}

// A report is three queries: one serves everyone for this long.
export const HEATING_CACHE_MS = 10 * 60_000;

export function registerHeatingMessages(
  server: Pick<MessageServer, "addHandler">,
  source: HeatingSource,
  tags: () => Promise<Tags>,
  nowMs: () => number = Date.now,
): void {
  let cache: {
    at: number;
    outdoor: string | null;
    report: HeatingReport | null;
  } | null = null;
  server.addHandler("getHeating", async (_request, reply) => {
    try {
      const current = await tags();
      const outdoor = outdoorSensor(current);
      if (
        !cache ||
        cache.outdoor !== outdoor ||
        nowMs() - cache.at > HEATING_CACHE_MS
      ) {
        cache = {
          at: nowMs(),
          outdoor,
          report: await buildHeatingReport(
            source,
            current,
            Math.floor(nowMs() / 1000),
          ),
        };
      }
      const message: HeatingMessage = { type: "heating", data: cache.report };
      reply(message);
    } catch (error) {
      console.error("Error building the heating report:", error);
      reply({
        type: "error",
        message: "Could not work out the heating report",
      });
    }
  });
}
