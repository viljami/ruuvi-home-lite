import { describe, expect, it } from "vitest";
import {
  ROLLUP_DELAY_SECONDS,
  parseExplain,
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
    ]);
    expect(rollup.metrics[0].metrics).toEqual([
      { min: {} },
      { max: {} },
      { avg: {} },
    ]);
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
    expect(parseExplain({ h: { metadata_id: null, rollup_metadata: null } }, "h")).toEqual(empty);
    expect(parseExplain({ h: null }, "h")).toEqual(empty);
  });
});
