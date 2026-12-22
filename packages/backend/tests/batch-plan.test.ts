import { describe, expect, it } from "vitest";
import { decisionFor, planBatch } from "../src/ingest/batch-plan.js";
import { PreferExtended } from "../src/ingest/prefer-extended.js";
import {
  AIR_6_PACKET,
  AIR_E1_PACKET,
  NATS_SUBJECT,
  gatewayPayload,
} from "./fixtures/gateway.js";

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
  const CLOUD = "ruuvi.cloud.C1:2B:3C:4D:5E:6F";
  it.each([
    ["a gateway reading 13 days late", 13 * 86400, NATS_SUBJECT, "write"],
    ["a gateway reading 15 days late", 15 * 86400, NATS_SUBJECT, "term"],
    ["a gateway reading 2 hours ahead", -7200, NATS_SUBJECT, "term"],
    ["a cloud reading 29 days old", 29 * 86400, CLOUD, "write"],
    ["a cloud reading past retention", 31 * 86400, CLOUD, "ack"],
    ["a cloud reading 2 hours ahead", -7200, CLOUD, "term"],
  ])("decides %s", (_name, age, subject, expected) => {
    const plan = planBatch(
      [message(NOW - age, NOW, undefined, subject)],
      OLDEST_KEPT,
    );
    expect(plan.decided[0]?.decision ?? "write").toBe(expected);
    if (expected === "write") {
      expect(plan.writes[0]!.reading).toMatchObject({
        sensorMac: "c1:2b:3c:4d:5e:6f",
        timestamp: NOW - age,
      });
    }
  });

  it("writes valid readings and decides the rest", () => {
    const plan = planBatch(
      [
        message(NOW),
        message(NOW + 1), // every event is kept, no sampling
        message(NOW, NOW, Buffer.from("x")),
        message(NOW - 15 * 86400),
        message(
          NOW,
          NOW,
          Buffer.from('{"state": "online"}'),
          "ruuvi.gw.gw_status",
        ),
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

describe("planBatch with a Ruuvi Air", () => {
  const air = (ts: number, packet: string) =>
    message(ts, NOW, gatewayPayload(ts, packet));

  it("stores E1 and skips the format 6 twin, also in later batches", () => {
    const formats = new PreferExtended();
    const first = planBatch(
      [
        air(NOW, AIR_6_PACKET),
        air(NOW, AIR_E1_PACKET),
        air(NOW + 1, AIR_6_PACKET),
      ],
      OLDEST_KEPT,
      formats,
    );
    expect(first.writes.map((w) => w.message)).toEqual([0, 1]);
    expect(first.decided).toEqual([
      { message: 2, decision: "ack", reason: "format 6, the sensor sends E1" },
    ]);
    const later = planBatch([air(NOW + 2, AIR_6_PACKET)], OLDEST_KEPT, formats);
    expect(later.writes).toEqual([]);
  });

  it("stores format 6 from a gateway that hears no E1", () => {
    const plan = planBatch(
      [air(NOW, AIR_6_PACKET), air(NOW + 1, AIR_6_PACKET)],
      OLDEST_KEPT,
    );
    expect(plan.writes).toHaveLength(2);
    expect(plan.writes[0]!.reading).toMatchObject({ co2: 201, pm25: 11.2 });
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
