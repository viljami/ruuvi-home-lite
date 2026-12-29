import { describe, expect, it } from "vitest";
import {
  ROLLUP_DELAY_SECONDS,
  parseExplain,
  rollsUpAllFields,
  rollupJobBody,
} from "../src/rollup/rollup-job.js";

describe("rollupJobBody", () => {
  it("rolls up hours per sensor, continuously, after the delay", () => {
    const { rollup }: any = rollupJobBody("r", "h", 1_000_000);
    expect(rollup).toMatchObject({
      source_index: "r",
      target_index: "h",
      continuous: true,
      enabled: true,
      delay: ROLLUP_DELAY_SECONDS * 1000,
      dimensions: [
        { date_histogram: { source_field: "timestamp", fixed_interval: "1h" } },
        { terms: { source_field: "sensorMac" } },
      ],
    });
    expect(rollup.metrics.map((m: any) => m.source_field)).toEqual([
      "temperature",
      "humidity",
      "pm1",
      "pm25",
      "pm4",
      "pm10",
      "co2",
      "vocIndex",
      "noxIndex",
      "luminosity",
      "airScore",
      "batteryVoltage",
      "rssi",
      "dewPoint",
      "absoluteHumidity",
    ]);
    expect(rollup.metrics[0].metrics).toEqual([
      { min: {} },
      { max: {} },
      { avg: {} },
    ]);
    expect(rollup.metrics[2].metrics).toEqual([{ avg: {} }]);
    // Peaks of what the air quality grades are read from.
    expect(rollup.metrics[6].metrics).toEqual([{ avg: {} }, { max: {} }]);
    expect(rollup.metrics[10].metrics).toEqual([{ avg: {} }, { min: {} }]);
  });

  it("tells a job that lacks one kind of metric of a field", () => {
    const older: any = rollupJobBody("r", "h", 0);
    older.rollup.metrics[6].metrics = [{ avg: {} }];
    expect(rollsUpAllFields(older)).toBe(false);
  });

  it("tells a job with the Ruuvi Air values from an older one", () => {
    expect(rollsUpAllFields(rollupJobBody("r", "h", 0))).toBe(true);
    const older: any = rollupJobBody("r", "h", 0);
    older.rollup.metrics = older.rollup.metrics.slice(0, 2);
    expect(rollsUpAllFields(older)).toBe(false);
    expect(rollsUpAllFields(undefined)).toBe(false);
  });

  it("is due a few seconds after it is created", () => {
    const { rollup }: any = rollupJobBody("r", "h", 1_000_000, 0);
    const { start_time, period, unit } = rollup.schedule.interval;
    expect(unit).toBe("Minutes");
    expect(start_time + period * 60_000 - 1_000_000_000).toBe(2000);
    expect(rollup.delay).toBe(0);
  });
});

describe("parseExplain", () => {
  it("reads the watermark of a continuous job in epoch seconds", () => {
    const body = {
      h: {
        metadata_id: "m",
        rollup_metadata: {
          continuous: {
            next_window_start_time: 1797397200000,
            next_window_end_time: 1797400800000,
          },
          status: "started",
          failure_reason: null,
        },
      },
    };
    expect(parseExplain(body, "h")).toEqual({
      watermark: 1797397200,
      status: "started",
      failureReason: null,
    });
  });

  it("has no watermark before the first run or for a missing job", () => {
    const empty = { watermark: null, status: null, failureReason: null };
    expect(
      parseExplain({ h: { metadata_id: null, rollup_metadata: null } }, "h"),
    ).toEqual(empty);
    expect(parseExplain({ h: null }, "h")).toEqual(empty);
  });
});
