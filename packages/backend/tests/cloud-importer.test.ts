import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import {
  CloudImporter,
  type OutgoingReading,
} from "../src/cloud/cloud-importer.js";
import { CloudError } from "../src/cloud/ruuvi-cloud-client.js";
import { FileState, MemoryState } from "../src/cloud/import-state.js";
import { slotRanges, slotStart, type SlotRange } from "../src/coverage.js";
import { planBatch } from "../src/ingest/batch-plan.js";
import { RUUVI_BLE_DATA } from "./fixtures/gateway.js";

const DAY = 86_400;
const NOW = 1_797_379_200; // on a slot boundary
const A = "c1:2b:3c:4d:5e:6f";
const B = "d1:2b:3c:4d:5e:6f";

// A cloud with one measurement every 15 minutes, `historyDays` back, and an
// app whose coverage is what it had plus what was published.
function world({ historyDays = 60, sensors = [A], covered = {} as Record<string, number[]> } = {}) {
  const slots = new Map<string, Set<number>>(
    Object.entries(covered).map(([mac, s]) => [mac, new Set(s)]),
  );
  const published: OutgoingReading[] = [];
  const clock = { now: NOW };
  const cloud = {
    sensors: vi.fn(async () => sensors),
    historyDays: vi.fn(async (_mac: string) => historyDays),
    history: vi.fn(async (_mac: string, from: number | null, to: number | null) => {
      const measurements = [];
      const start = Math.max(from!, clock.now - historyDays * DAY);
      for (let t = slotStart(start) + 60; t <= to!; t += 900) {
        measurements.push({ timestamp: t, data: RUUVI_BLE_DATA });
      }
      return { measurements, maxHistoryDays: historyDays };
    }),
  };
  const deps = {
    cloud,
    coverage: async (r: { from: number; to: number; sensors: string[] }) =>
      Object.fromEntries(
        r.sensors.map((mac): [string, SlotRange[]] => [
          mac,
          slotRanges(
            [...(slots.get(mac) ?? [])]
              .filter((s) => s >= r.from && s < r.to)
              .sort((a, b) => a - b),
          ),
        ]),
      ),
    publish: async (readings: OutgoingReading[]) => {
      for (const reading of readings) {
        published.push(reading);
        const mac = reading.subject.split(".")[2]!.toLowerCase();
        if (!slots.has(mac)) slots.set(mac, new Set());
        slots.get(mac)!.add(slotStart(JSON.parse(reading.payload).ts));
      }
    },
    state: new MemoryState(),
    now: () => clock.now,
  };
  const run = (options = {}) =>
    new CloudImporter(deps, { retentionDays: 1095, sensors: [], ...options }).run();
  return { cloud, deps, published, clock, run };
}

const times = (readings: OutgoingReading[]) =>
  readings.map((r) => JSON.parse(r.payload).ts as number);

describe("CloudImporter", () => {
  it("imports the whole history once, each reading once", async () => {
    const w = world();
    const report = await w.run();
    const all = times(w.published);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBeGreaterThan(59 * 96);
    expect(Math.min(...all)).toBeLessThan(NOW - 59 * DAY);
    expect(Math.max(...all)).toBeLessThan(NOW - 900);
    expect(report).toMatchObject({ sensors: 1, published: all.length, failed: [] });

    expect(report.complete).toBe(1);

    // Later runs look only at recent gaps.
    w.cloud.history.mockClear();
    w.cloud.historyDays.mockClear();
    w.clock.now += 3600;
    expect(await w.run()).toMatchObject({ published: 4, complete: 1 });
    expect(w.cloud.historyDays).not.toHaveBeenCalled();
    expect(w.cloud.history).toHaveBeenCalledOnce();
    expect(w.cloud.history.mock.calls[0]![1]).toBeGreaterThanOrEqual(NOW - 900);
  });

  it("publishes only into slots without a reading, and what ingest accepts", async () => {
    const hole = NOW - 10 * 900;
    const covered: number[] = [];
    for (let s = NOW - 61 * DAY; s < NOW; s += 900) {
      if (s !== hole) covered.push(s);
    }
    const w = world({ covered: { [A]: covered } });
    await w.run();
    expect(times(w.published)).toEqual([hole + 60]);
    expect(w.published[0]!.subject).toBe("ruuvi.cloud.C1:2B:3C:4D:5E:6F");

    const [message] = w.published;
    const plan = planBatch(
      [{ subject: message!.subject, data: Buffer.from(message!.payload), storedAtSeconds: NOW + 100 * DAY }],
      0,
    );
    expect(plan.writes[0]!.reading).toMatchObject({ sensorMac: A, timestamp: hole + 60 });
  });

  it("asks nothing for a sensor without gaps", async () => {
    const covered: number[] = [];
    for (let s = NOW - 61 * DAY; s < NOW; s += 900) covered.push(s);
    const w = world({ covered: { [A]: covered } });
    await w.run();
    expect(w.cloud.history).not.toHaveBeenCalled();
  });

  it("goes on with an interrupted backfill where it stopped", async () => {
    const w = world({ historyDays: 100 });
    const real = w.cloud.history.getMockImplementation()!;
    let calls = 0;
    w.cloud.history.mockImplementation(async (...args) => {
      if (++calls === 3) throw new CloudError("throttled", "429");
      return real(...args);
    });
    await expect(w.run()).rejects.toMatchObject({ kind: "throttled" });
    const before = w.published.length;
    expect(before).toBeGreaterThan(0);
    await w.run();
    const all = times(w.published);
    expect(new Set(all).size).toBe(all.length);
    expect(Math.min(...all)).toBeLessThan(NOW - 99 * DAY);
  });

  it("skips a sensor the cloud fails for, and takes it up next time", async () => {
    const w = world({ sensors: [A, B], historyDays: 40 });
    const real = w.cloud.history.getMockImplementation()!;
    w.cloud.history.mockImplementation(async (...args) => {
      if (args[0] === B) throw new CloudError("unavailable", "403");
      return real(...args);
    });
    expect((await w.run()).failed).toEqual([B]);
    expect(w.published.every((r) => r.subject.endsWith("C1:2B:3C:4D:5E:6F"))).toBe(true);
    w.cloud.history.mockImplementation(real);
    const report = await w.run();
    expect(report.failed).toEqual([]);
    expect(report.published).toBeGreaterThan(39 * 96);
  });

  it("stops when the cloud fails for several sensors", async () => {
    const w = world({ sensors: [A, B, "e1:2b:3c:4d:5e:6f"] });
    w.cloud.history.mockRejectedValue(new CloudError("unavailable", "500"));
    await expect(w.run()).rejects.toMatchObject({ kind: "unavailable" });
    expect(w.cloud.history).toHaveBeenCalledTimes(3);
  });

  it("imports only chosen sensors, within retention", async () => {
    const w = world({ sensors: [A, B] });
    await w.run({ sensors: [B], retentionDays: 5 });
    expect(new Set(w.published.map((r) => r.subject))).toEqual(
      new Set(["ruuvi.cloud.D1:2B:3C:4D:5E:6F"]),
    );
    expect(Math.min(...times(w.published))).toBeGreaterThan(NOW - 5 * DAY);
  });

  it("leaves history alone on a plan without any", async () => {
    const w = world({ historyDays: 0 });
    await w.run();
    expect(w.published).toEqual([]);
    expect(w.cloud.historyDays).toHaveBeenCalledOnce();
    expect(await w.run()).toMatchObject({ complete: 0, noHistory: 1 });
  });

  it("counts readings it cannot decode", async () => {
    const w = world();
    w.cloud.history.mockResolvedValueOnce({
      measurements: [{ timestamp: NOW - 1800, data: "00" }],
      maxHistoryDays: 60,
    });
    expect((await w.run()).unreadable).toBe(1);
  });
});

describe("FileState", () => {
  it("keeps the state, and starts over from a damaged file", () => {
    const path = join(mkdtempSync(join(tmpdir(), "state-")), "sub", "s.json");
    const state = new FileState(path);
    expect(state.load()).toEqual({ backfilledFrom: {}, lastDailyAt: 0 });
    state.save({ backfilledFrom: { [A]: 5 }, lastDailyAt: 7 });
    expect(new FileState(path).load()).toEqual({
      backfilledFrom: { [A]: 5 },
      lastDailyAt: 7,
    });
    writeFileSync(path, "{");
    expect(state.load().lastDailyAt).toBe(0);
  });
});
