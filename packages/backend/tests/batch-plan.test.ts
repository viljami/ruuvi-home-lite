import { describe, expect, it } from "vitest";
import { decisionFor, planBatch } from "../src/ingest/batch-plan.js";
import { Sampler } from "../src/ingest/sampler.js";
import { NATS_SUBJECT, gatewayPayload } from "./fixtures/gateway.js";

const NOW = 1797345678;
const message = (ts: number, storedAt: number = NOW, data?: Uint8Array) => ({
  subject: NATS_SUBJECT,
  data: data ?? gatewayPayload(ts),
  storedAtSeconds: storedAt,
});

describe("planBatch", () => {
  it("writes valid readings and decides the rest", () => {
    const plan = planBatch(
      [
        message(NOW),
        message(NOW + 3),
        message(NOW, NOW, Buffer.from("x")),
        message(NOW - 7200),
      ],
      new Sampler(10),
    );
    expect(plan.writes.map((w) => w.message)).toEqual([0]);
    expect(plan.decided).toEqual([
      { message: 1, decision: "ack", reason: "sampled out" },
      { message: 2, decision: "term", reason: "bad-json" },
      { message: 3, decision: "term", reason: "invalid clock-skew" },
    ]);
  });

  it("accepts a backlog replayed long after it was stored", () => {
    const storedHoursAgo = NOW - 6 * 3600;
    const plan = planBatch(
      [message(storedHoursAgo, storedHoursAgo)],
      new Sampler(0),
    );
    expect(plan.writes).toHaveLength(1);
  });
});

describe("decisionFor", () => {
  it.each([
    ["stored", "ack"],
    ["duplicate", "ack"],
    ["retry", "nak"],
    ["rejected", "term"],
  ] as const)("%s -> %s", (outcome, decision) => {
    expect(decisionFor({ outcome, reason: null })).toBe(decision);
  });
});
