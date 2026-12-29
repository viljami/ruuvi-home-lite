import {
  gaps,
  inRanges,
  slotStart,
  MAX_COVERAGE_SENSORS,
  SLOT_SECONDS,
  type CoverageRequest,
  type SlotRange,
} from "../coverage.js";
import { cloudSubject, parseGatewayMessage } from "../gateway-message.js";
import {
  CloudError,
  type CloudMeasurement,
  type RuuviCloudClient,
} from "./ruuvi-cloud-client.js";
import type { StateStore } from "./import-state.js";

// Copies readings from Ruuvi Cloud into the stream, only for 15-minute slots
// in which the app has no reading of that sensor. Each run looks at the last
// day (once a day the last two weeks), then goes on with the backfill, newest
// month first, until the account's history or the retention ends.

const HOUR = 3600;
const DAY = 24 * HOUR;
const RECENT_SECONDS = DAY;
const DAILY_SECONDS = 14 * DAY;
export const CHUNK_SECONDS = 30 * DAY;
// Slots that ended less than this ago may still get gateway readings.
const SETTLE_SECONDS = SLOT_SECONDS;
// One sensor the cloud cannot answer for is skipped until the next run; this
// many mean the cloud itself is in trouble, and the run ends.
const MAX_FAILURES = 3;
// `backfilledFrom` of a sensor whose whole history has been looked at.
const COMPLETE = 0;

export interface OutgoingReading {
  subject: string;
  id: string; // the same reading published again within minutes is dropped
  payload: string;
}

export interface ImporterDeps {
  cloud: Pick<RuuviCloudClient, "sensors" | "history" | "historyDays">;
  // Covered slots, once the app has stored everything in the stream.
  coverage(request: CoverageRequest): Promise<Record<string, SlotRange[]>>;
  publish(readings: OutgoingReading[]): Promise<void>;
  state: StateStore;
  now?: () => number; // epoch seconds
  pause?: () => Promise<void>; // before each cloud request
  // After each part of the backfill, which now reaches back to `from`.
  progress?: (from: number, report: ImportReport) => void;
}

export interface ImporterOptions {
  retentionDays: number;
  sensors: string[]; // only these; empty for all the account owns
}

export interface ImportReport {
  sensors: number;
  requests: number;
  published: number;
  unreadable: number; // in a gap, but not a reading the app can store
  failed: string[]; // sensors skipped after an error
  complete: number; // sensors whose whole history has been looked at
  noHistory: number; // sensors whose Ruuvi plan gives no history
}

// The gateway's message format, so ingest reads both alike.
export function toMessage(
  sensorMac: string,
  measurement: CloudMeasurement,
): OutgoingReading | null {
  const subject = cloudSubject(sensorMac);
  const payload = JSON.stringify({
    gw_mac: measurement.gwmac,
    rssi: measurement.rssi,
    ts: measurement.timestamp,
    data: measurement.data,
  });
  const parsed = parseGatewayMessage(subject, Buffer.from(payload), 0);
  return parsed.ok
    ? { subject, id: `${subject}-${measurement.timestamp}`, payload }
    : null;
}

export class CloudImporter {
  constructor(
    private readonly deps: ImporterDeps,
    private readonly options: ImporterOptions,
  ) {}

  private now(): number {
    return (this.deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  }

  async run(): Promise<ImportReport> {
    const { cloud, state: store } = this.deps;
    const report: ImportReport = {
      sensors: 0,
      requests: 0,
      published: 0,
      unreadable: 0,
      failed: [],
      complete: 0,
      noHistory: 0,
    };
    const wanted = new Set(this.options.sensors);
    const sensors = [...new Set(await cloud.sensors())].filter(
      (mac) => wanted.size === 0 || wanted.has(mac),
    );
    report.sensors = sensors.length;

    const now = this.now();
    const end = slotStart(now - SETTLE_SECONDS);
    const oldest = slotStart(now - this.options.retentionDays * DAY) + SLOT_SECONDS;
    const state = store.load();
    const daily = now - state.lastDailyAt >= DAY;
    const recent = Math.max(
      end - (daily ? DAILY_SECONDS : RECENT_SECONDS),
      oldest,
    );
    await this.fill(sensors, recent, end, report);
    if (daily && report.failed.length === 0) {
      state.lastDailyAt = now;
    }
    store.save(state);

    // Backfill, newest first. A new sensor goes on from what was just filled.
    const limits = new Map<string, number>();
    for (const mac of sensors) {
      if (report.failed.includes(mac)) {
        continue;
      }
      state.backfilledFrom[mac] ??= recent;
      if (state.backfilledFrom[mac] === COMPLETE) {
        report.complete++;
        continue;
      }
      const days = await this.ask(mac, report, () => cloud.historyDays(mac));
      if (days) {
        limits.set(mac, Math.max(oldest, slotStart(now - days * DAY)));
      } else if (days === 0) {
        report.noHistory++;
      }
    }
    for (;;) {
      // The sensors whose backfill is least far go together, so they share
      // the coverage lookup.
      const open = [...limits].filter(
        ([mac]) =>
          state.backfilledFrom[mac] !== COMPLETE &&
          !report.failed.includes(mac),
      );
      if (open.length === 0) {
        return report;
      }
      const to = Math.max(...open.map(([mac]) => state.backfilledFrom[mac]!));
      const group = open.filter(([mac]) => state.backfilledFrom[mac] === to);
      const from = Math.max(
        to - CHUNK_SECONDS,
        Math.min(...group.map(([, limit]) => limit)),
      );
      await this.fill(
        group.map(([mac]) => mac),
        from,
        to,
        report,
      );
      for (const [mac, limit] of group) {
        if (!report.failed.includes(mac)) {
          state.backfilledFrom[mac] = from <= limit ? COMPLETE : from;
          report.complete += from <= limit ? 1 : 0;
        }
      }
      store.save(state);
      this.deps.progress?.(from, report);
    }
  }

  // One paced request to the cloud, or null when it failed for this sensor.
  private async ask<T>(
    mac: string,
    report: ImportReport,
    request: () => Promise<T>,
  ): Promise<T | null> {
    await this.deps.pause?.();
    report.requests++;
    try {
      return await request();
    } catch (error) {
      const oneSensor =
        error instanceof CloudError && error.kind === "unavailable";
      if (!oneSensor || report.failed.length + 1 >= MAX_FAILURES) {
        throw error;
      }
      console.warn(`Skipping ${mac} in this run: ${error.message}`);
      report.failed.push(mac);
      return null;
    }
  }

  // Fills the gaps in [from, to).
  private async fill(
    sensors: string[],
    from: number,
    to: number,
    report: ImportReport,
  ): Promise<void> {
    for (let i = 0; i < sensors.length; i += MAX_COVERAGE_SENSORS) {
      const batch = sensors.slice(i, i + MAX_COVERAGE_SENSORS);
      const covered = await this.deps.coverage({ from, to, sensors: batch });
      for (const mac of batch) {
        const missing = gaps(covered[mac] ?? [], from, to);
        if (missing.length > 0 && !report.failed.includes(mac)) {
          await this.fillSensor(mac, missing, report);
        }
      }
    }
  }

  private async fillSensor(
    mac: string,
    missing: SlotRange[],
    report: ImportReport,
  ): Promise<void> {
    // One request from the first gap to the end of the last.
    const history = await this.ask(mac, report, () =>
      this.deps.cloud.history(mac, missing[0]![0], missing.at(-1)![1]),
    );
    const readings: OutgoingReading[] = [];
    for (const measurement of history?.measurements ?? []) {
      if (!inRanges(missing, measurement.timestamp)) {
        continue;
      }
      const message = toMessage(mac, measurement);
      if (message) {
        readings.push(message);
      } else {
        report.unreadable++;
      }
    }
    await this.deps.publish(readings);
    report.published += readings.length;
  }
}
