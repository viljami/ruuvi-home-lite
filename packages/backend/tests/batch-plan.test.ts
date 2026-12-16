import { describe, expect, it } from "vitest";
import { decisionFor, planBatch } from "../src/ingest/batch-plan.js";
import { NATS_SUBJECT, gatewayPayload } from "./fixtures/gateway.js";

const NOW = 1797345678;
const OLDEST_KEPT = NOW - 30 * 86400;
const message = (
  ts: number,
  storedAt: number = NOW,
  data?: Uint8Array,
  subject: string = NATS_SUBJECT,
) => ({
  subject,
  data: data ?? gatewayPayload(ts),
  storedAtSeconds: storedAt,
});

describe("planBatch", () => {
  it("writes valid readings and decides the rest", () => {
    const plan = planBatch(
      [
        message(NOW),
        message(NOW + 1), // every event is kept, no sampling
        message(NOW, NOW, Buffer.from("x")),
        message(NOW - 7200),
        message(NOW, NOW, Buffer.from('{"state": "online"}'), "ruuvi.gw.gw_status"),
      ],
      OLDEST_KEPT,
    );
    expect(plan.writes.map((w) => w.message)).toEqual([0, 1]);
    expect(plan.decided).toEqual([
      { message: 2, decision: "term", reason: "bad-json" },
      { message: 3, decision: "term", reason: "invalid clock-skew" },
      { message: 4, decision: "ack", reason: "gateway-status" },
    ]);
  });

  it("accepts a backlog replayed long after it was stored", () => {
    const storedHoursAgo = NOW - 6 * 3600;
    const plan = planBatch(
      [message(storedHoursAgo, storedHoursAgo)],
      OLDEST_KEPT,
    );
    expect(plan.writes).toHaveLength(1);
  });

  it("skips readings older than the retention window on replay", () => {
    const old = OLDEST_KEPT - 1;
    const plan = planBatch([message(old, old)], OLDEST_KEPT);
    expect(plan.writes).toEqual([]);
    expect(plan.decided).toEqual([
      { message: 0, decision: "ack", reason: "past retention" },
    ]);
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
