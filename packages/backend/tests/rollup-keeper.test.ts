import { describe, expect, it, vi } from "vitest";
import { RollupKeeper } from "../src/rollup/rollup-keeper.js";
import type { EdgewitStore } from "../src/edgewit/edgewit-store.js";

function fakeStore(state: {
  exists: boolean;
  watermark: number | null;
  status?: string | null;
  retention?: "applied" | "missing" | "refused";
  current?: boolean;
}) {
  return {
    rollupState: vi.fn(async () => ({
      exists: state.exists,
      current: state.current ?? state.exists,
      watermark: state.watermark,
      status: state.status ?? null,
      failureReason: null,
    })),
    createRollupJob: vi.fn(async () => {}),
    restartRollupJob: vi.fn(async () => {}),
    deleteRollups: vi.fn(async () => ["h"]),
    applyRollupRetention: vi.fn(async () => state.retention ?? "applied"),
  };
}

const keeper = (store: ReturnType<typeof fakeStore>, caughtUp: () => boolean) =>
  new RollupKeeper(store as unknown as EdgewitStore, caughtUp);

describe("RollupKeeper", () => {
  it("creates the job only once ingest has caught up", async () => {
    const store = fakeStore({ exists: false, watermark: null });
    let caughtUp = false;
    const rollups = keeper(store, () => caughtUp);
    await rollups.check();
    expect(store.createRollupJob).not.toHaveBeenCalled();
    caughtUp = true;
    await rollups.check();
    expect(store.createRollupJob).toHaveBeenCalledOnce();
  });

  it("leaves a running job alone and restarts a failed one", async () => {
    const store = fakeStore({ exists: true, watermark: 7200 });
    const rollups = keeper(store, () => true);
    await rollups.check();
    expect(store.createRollupJob).not.toHaveBeenCalled();
    expect(store.restartRollupJob).not.toHaveBeenCalled();
    expect(rollups.status.watermark).toBe("1970-01-01T02:00:00.000Z");

    const failed = fakeStore({
      exists: true,
      watermark: 7200,
      status: "failed",
    });
    await keeper(failed, () => true).check();
    expect(failed.restartRollupJob).toHaveBeenCalledOnce();
  });

  it("rebuilds a job that lacks the Ruuvi Air values, once caught up", async () => {
    const store = fakeStore({ exists: true, watermark: 7200, current: false });
    let caughtUp = false;
    const rollups = keeper(store, () => caughtUp);
    await rollups.check();
    expect(store.deleteRollups).not.toHaveBeenCalled();
    caughtUp = true;
    await rollups.check();
    expect(store.deleteRollups).toHaveBeenCalledOnce();
    expect(store.createRollupJob).toHaveBeenCalledOnce();
    expect(rollups.status.rebuilds).toBe(1);
  });

  it("rebuilds the rollups after a reading for a rolled-up hour, once caught up", async () => {
    const store = fakeStore({ exists: true, watermark: 7200 });
    let caughtUp = false;
    const rollups = keeper(store, () => caughtUp);
    await rollups.check(); // learns the watermark
    rollups.onStored(7200); // the first hour not rolled up: fine
    rollups.onStored(7199); // late
    expect(rollups.status.lateReadings).toBe(1);

    await rollups.check();
    expect(store.deleteRollups).not.toHaveBeenCalled(); // still draining
    caughtUp = true;
    await rollups.check();
    expect(store.deleteRollups).toHaveBeenCalledOnce();
    expect(store.createRollupJob).toHaveBeenCalledOnce();
    expect(rollups.status.rebuilds).toBe(1);

    await rollups.check(); // nothing late since
    expect(store.deleteRollups).toHaveBeenCalledOnce();
  });

  it("sets the retention on the rollup index once it exists", async () => {
    const store = fakeStore({
      exists: true,
      watermark: 7200,
      retention: "missing",
    });
    const rollups = keeper(store, () => true);
    await rollups.check();
    expect(store.applyRollupRetention).toHaveBeenCalledOnce();
    store.applyRollupRetention.mockResolvedValueOnce("applied");
    await rollups.check();
    await rollups.check(); // set: not asked again
    expect(store.applyRollupRetention).toHaveBeenCalledTimes(2);
    expect(store.deleteRollups).not.toHaveBeenCalled();
  });

  it("rebuilds a rollup index that refuses a retention, then sets it", async () => {
    const store = fakeStore({
      exists: true,
      watermark: 7200,
      retention: "refused",
    });
    const rollups = keeper(store, () => true);
    await rollups.check();
    expect(store.deleteRollups).toHaveBeenCalledOnce();
    expect(store.createRollupJob).toHaveBeenCalledOnce();
    expect(rollups.status.rebuilds).toBe(1);
    store.applyRollupRetention.mockResolvedValueOnce("applied");
    await rollups.check();
    expect(store.applyRollupRetention).toHaveBeenCalledTimes(2);
    expect(store.deleteRollups).toHaveBeenCalledOnce();
  });

  it("counts nothing as late before the first watermark", () => {
    const rollups = keeper(
      fakeStore({ exists: false, watermark: null }),
      () => true,
    );
    rollups.onStored(0);
    expect(rollups.status.lateReadings).toBe(0);
  });

  it("logs a failed check and tries again next time", async () => {
    const store = fakeStore({ exists: false, watermark: null });
    store.rollupState.mockRejectedValueOnce(new Error("down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const rollups = keeper(store, () => true);
    await rollups.check();
    expect(error).toHaveBeenCalled();
    await rollups.check();
    expect(store.createRollupJob).toHaveBeenCalledOnce();
    error.mockRestore();
  });
});
