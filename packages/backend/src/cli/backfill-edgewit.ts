#!/usr/bin/env node
import sqlite from "sqlite3";
import type { ExtendedSensorReading } from "@ruuvi-home/shared";
import { loadPipelineConfig } from "../config.js";
import { EdgewitClient } from "../edgewit/client.js";
import { EdgewitStore } from "../edgewit/edgewit-store.js";
import { monthKey } from "../edgewit/readings-index.js";
import { findInvalidField } from "../reading-validator.js";
import { Sampler } from "../ingest/sampler.js";

// Copies the SQLite history (sensor_data and sensor_names) into Edgewit.
// Safe to re-run: ids are deterministic, so rows already copied are skipped
// as duplicates. Applies the same SAMPLE_SECONDS and RETENTION_MONTHS as ingest.
//
//   DB_PATH=data/ruuvi.db EDGEWIT_URL=... node dist/cli/backfill-edgewit.js

const PAGE_SIZE = 2000;
const MONTH_SECONDS = 30.44 * 24 * 60 * 60;

export function rowToReading(
  row: Record<string, unknown>,
): ExtendedSensorReading {
  const num = (key: string): number | null =>
    typeof row[key] === "number" ? (row[key] as number) : null;
  return {
    sensorMac: String(row.sensorMac).toLowerCase(),
    temperature: Number(row.temperature),
    humidity: num("humidity"),
    timestamp: Number(row.timestamp),
    pressure: num("pressure"),
    batteryVoltage: num("batteryVoltage"),
    txPower: num("txPower"),
    movementCounter: num("movementCounter"),
    measurementSequence: num("measurementSequence"),
    accelerationX: num("accelerationX"),
    accelerationY: num("accelerationY"),
    accelerationZ: num("accelerationZ"),
  };
}

function all(
  db: sqlite.Database,
  sql: string,
  params: unknown[],
): Promise<any[]> {
  return new Promise((resolve, reject) =>
    db.all(sql, params, (error, rows) =>
      error ? reject(error) : resolve(rows),
    ),
  );
}

async function main(): Promise<void> {
  const config = loadPipelineConfig();
  const db = new sqlite.Database(
    process.env.DB_PATH || "data/ruuvi.db",
    sqlite.OPEN_READONLY,
  );
  const store = new EdgewitStore(new EdgewitClient(config.edgewit), {
    readingsPrefix: config.edgewit.readingsPrefix,
    sensorNamesIndex: config.edgewit.sensorNamesIndex,
  });
  await store.ensureIndices();

  const oldestKept =
    Date.now() / 1000 - (config.edgewit.retentionMonths + 1) * MONTH_SECONDS;
  const sampler = new Sampler(config.ingest.sampleSeconds);
  const ensuredMonths = new Set<string>();
  const totals = { read: 0, written: 0, duplicates: 0, skipped: 0, failed: 0 };

  // Keyset pages sorted by sensor, then time, so the sampler sees each
  // sensor in order and memory stays flat on large databases.
  let cursor: [string, number, number] = ["", -1, -1];
  for (;;) {
    const rows = await all(
      db,
      `SELECT * FROM sensor_data WHERE (sensorMac, timestamp, id) > (?, ?, ?)
       ORDER BY sensorMac, timestamp, id LIMIT ?`,
      [...cursor, PAGE_SIZE],
    );
    if (rows.length === 0) {
      break;
    }
    const last = rows[rows.length - 1];
    cursor = [last.sensorMac, last.timestamp, last.id];

    const batch: ExtendedSensorReading[] = [];
    for (const row of rows) {
      totals.read++;
      const reading = rowToReading(row);
      const keep =
        reading.timestamp >= oldestKept &&
        !findInvalidField(reading, reading.timestamp) &&
        sampler.keep(reading.sensorMac, reading.timestamp);
      if (!keep) {
        totals.skipped++;
        continue;
      }
      const month = monthKey(reading.timestamp);
      if (!ensuredMonths.has(month)) {
        await store.ensureReadingsIndexFor(reading.timestamp);
        ensuredMonths.add(month);
      }
      batch.push(reading);
    }
    for (const result of await store.writeReadings(batch)) {
      if (result.outcome === "stored") totals.written++;
      else if (result.outcome === "duplicate") totals.duplicates++;
      else totals.failed++;
    }
    console.log("Backfill progress", totals);
  }

  for (const name of await all(
    db,
    "SELECT sensorMac, customName FROM sensor_names",
    [],
  )) {
    await store.setSensorName(
      String(name.sensorMac).toLowerCase(),
      name.customName,
    );
  }
  db.close();
  console.log("Backfill done", totals);
  if (totals.failed > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1]?.endsWith("backfill-edgewit.js")) {
  main().catch((error) => {
    console.error("Backfill failed:", error);
    process.exit(1);
  });
}
