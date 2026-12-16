import { describe, expect, it, vi } from "vitest";
import { HourlyRollup, monthsBetween } from "../src/rollup/hourly-rollup.js";
import type { EdgewitStore } from "../src/edgewit/edgewit-store.js";

const H = 3600;
const T = 1797379200; // 2026-12-16T00:00:00Z
const at = (iso: string) => Date.parse(iso) / 1000;

function fakeStore(overrides: Partial<EdgewitStore> = {}) {
  return {
    rollUp: vi.fn(async () => 1),
    hourCounts: vi.fn(async () => new Map<number, number>()),
    ...overrides,
  } as unknown as EdgewitStore & {
    rollUp: ReturnType<typeof vi.fn>;
    hourCounts: ReturnType<typeof vi.fn>;
  };
}

describe("HourlyRollup", () => {
  it("rolls up each dirty span once and reports new rollups", async () => {
    const store = fakeStore();
    const onRolledUp = vi.fn();
    const rollup = new HourlyRollup(store, onRolledUp);
    rollup.markDirty(T + 10);
    rollup.markDirty(T + H + 10);
    rollup.markDirty(T + 20);
    await rollup.run();
    expect(store.rollUp).toHaveBeenCalledOnce();
    expect(store.rollUp).toHaveBeenCalledWith(T, T + 2 * H);
    expect(onRolledUp).toHaveBeenCalledOnce();
    expect(rollup.pendingHours).toBe(0);

    await rollup.run(); // nothing dirty
    expect(store.rollUp).toHaveBeenCalledOnce();
  });

  it("keeps the hours of a failed span for the next run", async () => {
    const store = fakeStore({
      rollUp: vi.fn(async () => {
        throw new Error("Edgewit down");
      }),
    });
    const rollup = new HourlyRollup(store);
    rollup.markDirty(T);
    rollup.markDirty(T + H);
    await rollup.run();
    expect(rollup.pendingHours).toBe(2);
  });

  it("marks hours whose rollup does not match the readings", async () => {
    const counts = (raw: boolean) =>
      raw
        ? new Map([
            [T, 5],
            [T + H, 7],
          ])
        : new Map([[T, 5]]);
    const store = fakeStore({
      hourCounts: vi.fn(async (_from, _to, rollup) => counts(!rollup)),
    });
    const rollup = new HourlyRollup(store);
    expect(await rollup.reconcile(T, T + 2 * H)).toBe(1);
    expect(rollup.pendingHours).toBe(1);
  });
});

describe("monthsBetween", () => {
  it("covers every UTC month from the first to the last", () => {
    expect(
      monthsBetween(at("2026-11-20T00:00:00Z"), at("2027-01-02T00:00:00Z")),
    ).toEqual([
      [at("2026-11-01T00:00:00Z"), at("2026-12-01T00:00:00Z")],
      [at("2026-12-01T00:00:00Z"), at("2027-01-01T00:00:00Z")],
      [at("2027-01-01T00:00:00Z"), at("2027-02-01T00:00:00Z")],
    ]);
  });
});
