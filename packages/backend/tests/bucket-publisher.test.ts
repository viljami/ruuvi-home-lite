import { describe, expect, it, vi } from "vitest";
import { BucketPublisher } from "../src/bucket-publisher.js";
import { previousBucketStart } from "../src/sensor-store.js";

const row = {
  sensorMac: "aa",
  timestamp: 3600,
  avgTemperature: 20,
  minTemperature: 19,
  maxTemperature: 21,
  avgHumidity: null,
  minHumidity: null,
  maxHumidity: null,
  dataPoints: 2,
};

function setup(ranges: string[]) {
  const source = { getRecentBuckets: vi.fn(async () => [row]) };
  const sink = {
    activeTimeRanges: vi.fn(() => ranges as any),
    sendBucketUpdate: vi.fn(),
  };
  return { source, sink, publisher: new BucketPublisher(source, sink) };
}

describe("BucketPublisher", () => {
  it("does nothing until readings were stored", async () => {
    const { source, publisher } = setup(["day"]);
    await publisher.publish();
    expect(source.getRecentBuckets).not.toHaveBeenCalled();
  });

  it("queries once per viewed range, then waits for new readings", async () => {
    const { source, sink, publisher } = setup(["day", "week"]);
    publisher.markDirty();
    await publisher.publish();
    expect(sink.sendBucketUpdate.mock.calls).toEqual([
      ["day", [row]],
      ["week", [row]],
    ]);
    await publisher.publish();
    expect(source.getRecentBuckets).toHaveBeenCalledTimes(2);
  });

  it("retries on the next interval when a query fails", async () => {
    const { source, sink, publisher } = setup(["day"]);
    source.getRecentBuckets.mockRejectedValueOnce(new Error("down"));
    publisher.markDirty();
    await publisher.publish();
    await publisher.publish();
    expect(sink.sendBucketUpdate).toHaveBeenCalledTimes(1);
  });
});

describe("previousBucketStart", () => {
  const at = (iso: string) => Date.parse(iso) / 1000;
  it.each([
    ["hour", "2026-12-16T09:53:20Z", "2026-12-16T09:52:00Z"],
    ["day", "2026-12-16T09:53:20Z", "2026-12-16T09:30:00Z"],
    ["week", "2026-12-16T09:53:20Z", "2026-12-16T08:00:00Z"],
    ["month", "2026-12-16T09:53:20Z", "2026-12-16T00:00:00Z"],
    ["year", "2026-01-16T09:53:20Z", "2026-01-15T00:00:00Z"],
  ] as const)("%s at %s starts at %s", (range, now, expected) => {
    expect(previousBucketStart(range, at(now))).toBe(at(expected));
  });
});
