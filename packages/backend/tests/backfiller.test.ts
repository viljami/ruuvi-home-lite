import { describe, expect, it, vi } from "vitest";
import {
  Backfiller,
  type BackfillState,
  type StreamMessage,
} from "../src/backfill/backfiller.js";
import type { BulkItemResult } from "../src/edgewit/bulk.js";
import { NATS_SUBJECT, gatewayPayload } from "./fixtures/gateway.js";

const T0 = 1_749_117_770;

function message(sequence: number): StreamMessage {
  return {
    sequence,
    subject: NATS_SUBJECT,
    data: gatewayPayload(T0 + sequence),
    storedAtSeconds: T0 + sequence,
  };
}

function setup(
  saved: BackfillState | null,
  { last = 5, outcomes = [] as BulkItemResult["outcome"][][] } = {},
) {
  const states = {
    value: saved,
    read: vi.fn(async () => states.value),
    write: vi.fn(async (state: BackfillState) => {
      states.value = state;
    }),
  };
  const source = {
    lastSequence: vi.fn(async () => last),
    // Sequences 1..7 exist, as if two more arrived after the update began.
    read: vi.fn(async (from: number, max: number) =>
      [1, 2, 3, 4, 5, 6, 7]
        .filter((sequence) => sequence >= from)
        .slice(0, max)
        .map(message),
    ),
  };
  const writer = {
    writeReadings: vi.fn(async (readings: unknown[]) => {
      const planned = outcomes.shift();
      return readings.map((_, i): BulkItemResult => ({
        outcome: planned?.[i] ?? "stored",
      }));
    }),
  };
  const onDone = vi.fn();
  const backfiller = new Backfiller(source, writer, states, {
    version: 2,
    oldestKept: () => 0,
    onDone,
    batchSize: 2,
    sleep: async () => {},
  });
  const finished = () => vi.waitFor(() => expect(onDone).toHaveBeenCalled());
  return { backfiller, states, source, writer, onDone, finished };
}

describe("Backfiller", () => {
  it.each([
    ["an Edgewit that was empty", true, null],
    ["readings already at this version", false, { version: 2 }],
    ["readings from a later version", false, { version: 3 }],
  ])("does nothing for %s", async (_name, fresh, saved) => {
    const { backfiller, source, states } = setup(saved);
    expect(await backfiller.start(fresh)).toBe(false);
    expect(source.read).not.toHaveBeenCalled();
    expect(states.value?.version).toBe(saved?.version ?? 2);
    expect(backfiller.status.state).toBe("not-needed");
  });

  it("forgets an unfinished backfill when Edgewit was emptied", async () => {
    const { backfiller, states } = setup({ version: 1, target: 9, done: 3 });
    expect(await backfiller.start(true)).toBe(false);
    expect(states.value).toEqual({ version: 2 });
  });

  it("writes every reading again, up to where the stream ended", async () => {
    const { backfiller, writer, states, finished } = setup(null);
    expect(await backfiller.start(false)).toBe(true);
    await finished();
    const written = writer.writeReadings.mock.calls.flatMap(
      ([readings]) => readings as { timestamp: number }[],
    );
    expect(written.map((r) => r.timestamp - T0)).toEqual([1, 2, 3, 4, 5]);
    expect(
      writer.writeReadings.mock.calls.every(([, a]) => a === "index"),
    ).toBe(true);
    expect(states.value).toEqual({ version: 2 });
    expect(backfiller.status).toMatchObject({
      state: "done",
      percent: 100,
      updated: 5,
    });
  });

  it("continues where an earlier run stopped", async () => {
    const { backfiller, source, finished } = setup({
      version: 1,
      target: 4,
      done: 2,
    });
    await backfiller.start(false);
    await finished();
    expect(source.lastSequence).not.toHaveBeenCalled();
    expect(source.read.mock.calls.map(([from]) => from)).toEqual([3]);
  });

  it("tries a batch again when Edgewit is busy", async () => {
    const { backfiller, source, finished } = setup(null, {
      last: 2,
      outcomes: [["stored", "retry"]],
    });
    await backfiller.start(false);
    await finished();
    expect(source.read.mock.calls.map(([from]) => from)).toEqual([1, 1]);
  });

  it("tries again after a failed read or write", async () => {
    const { backfiller, source, writer, finished } = setup(null, { last: 2 });
    source.read.mockRejectedValueOnce(new Error("nats down"));
    writer.writeReadings.mockRejectedValueOnce(new Error("edgewit down"));
    await backfiller.start(false);
    await finished();
    expect(backfiller.status.updated).toBe(2);
  });

  it("ends when the stream no longer has the messages", async () => {
    const { backfiller, source, states, finished } = setup(null, { last: 50 });
    await backfiller.start(false);
    await finished();
    expect(source.read.mock.calls.length).toBeGreaterThan(4);
    expect(states.value).toEqual({ version: 2 });
  });

  it("saves how far it got when stopped", async () => {
    const { backfiller, states, onDone } = setup(null);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const waiting = new Backfiller(
      { lastSequence: async () => 5, read: async () => [message(1)] },
      { writeReadings: async () => [{ outcome: "stored" }] },
      states,
      { version: 2, oldestKept: () => 0, onDone, sleep: () => gate },
    );
    await waiting.start(false);
    await vi.waitFor(() => expect(waiting.status.done).toBe(1));
    const stopping = waiting.stop();
    release();
    await stopping;
    expect(states.value).toEqual({ version: 1, target: 5, done: 1 });
    expect(onDone).not.toHaveBeenCalled();
    void backfiller;
  });

  it("waits while live ingest has a backlog", async () => {
    let idle = false;
    const { states, source, writer } = setup(null, { last: 1 });
    const onDone = vi.fn();
    const backfiller = new Backfiller(source, writer, states, {
      version: 2,
      oldestKept: () => 0,
      idle: () => idle,
      onDone,
      sleep: async () => {
        await new Promise((resolve) => setImmediate(resolve));
      },
    });
    await backfiller.start(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(source.read).not.toHaveBeenCalled();
    idle = true;
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
  });
});
