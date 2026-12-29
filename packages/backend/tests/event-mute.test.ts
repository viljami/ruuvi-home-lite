import { describe, expect, it } from "vitest";
import {
  applyEventEdit,
  applyMute,
  changeMutes,
  muteFor,
  type EventMute,
  type HomeEvent,
} from "@ruuvi-home/shared";

const MAC = "c1:00:00:00:00:04";
const event = (changes: Partial<HomeEvent> = {}): HomeEvent => ({
  id: "climate-c10000000004-100",
  kind: "climate",
  sensorMac: MAC,
  start: 100,
  end: 700,
  score: 3,
  values: [],
  status: "open",
  ...changes,
});
const sauna: EventMute = { sensorMac: MAC, kind: "climate", cause: "sauna" };

describe("muteFor", () => {
  it.each([
    ["the same sensor and kind", event(), true],
    ["another kind", event({ kind: "air" }), false],
    ["another sensor", event({ sensorMac: "c1:00:00:00:00:05" }), false],
  ])("covers %s: %s", (_name, one, covered) => {
    expect(muteFor([sauna], one) !== undefined).toBe(covered);
  });
});

describe("applyMute", () => {
  it("resolves an expected event as it is found, with its cause", () => {
    expect(applyMute(event(), [sauna], 5000)).toEqual({
      ...event(),
      status: "resolved",
      resolvedAt: 5000,
      expected: true,
      cause: "sauna",
    });
  });

  it("keeps the cause someone already gave", () => {
    const named = event({ cause: "airing" });
    expect(applyMute(named, [sauna], 1).cause).toBe("airing");
  });

  it.each([
    ["an event nobody expects", event({ kind: "air" })],
    [
      "an event that is resolved already",
      event({ status: "resolved", resolvedAt: 9 }),
    ],
  ])("leaves %s alone", (_name, one) => {
    expect(applyMute(one, [sauna], 5000)).toBe(one);
  });

  it("is no longer expected once someone opens it again", () => {
    const muted = applyMute(event(), [sauna], 5000);
    expect(applyEventEdit(muted, { status: "open" }, 6000)).toEqual({
      ...event(),
      cause: "sauna",
    });
  });
});

describe("changeMutes", () => {
  it("expects a kind of event from a sensor", () => {
    expect(
      changeMutes([], {
        sensorMac: MAC.toUpperCase(),
        kind: "climate",
        muted: true,
        cause: "sauna",
      }),
    ).toEqual([sauna]);
  });

  it("replaces the rule for the same sensor and kind", () => {
    expect(
      changeMutes([sauna], { sensorMac: MAC, kind: "climate", muted: true }),
    ).toEqual([{ sensorMac: MAC, kind: "climate" }]);
  });

  it("stops expecting", () => {
    const air: EventMute = { sensorMac: MAC, kind: "air" };
    expect(
      changeMutes([sauna, air], {
        sensorMac: MAC,
        kind: "climate",
        muted: false,
      }),
    ).toEqual([air]);
  });

  it.each([
    ["no sensor", { kind: "climate", muted: true }],
    [
      "a kind that does not exist",
      { sensorMac: MAC, kind: "noise", muted: true },
    ],
    ["no yes or no", { sensorMac: MAC, kind: "climate" }],
    [
      "an unknown cause",
      { sensorMac: MAC, kind: "climate", muted: true, cause: "aliens" },
    ],
    ["nothing", null],
  ])("refuses %s", (_name, change) => {
    expect(typeof changeMutes([], change)).toBe("string");
  });

  it("refuses more rules than a home can have", () => {
    const many = Array.from({ length: 200 }, (_, i): EventMute => ({
      sensorMac: `c1:00:00:00:${String(Math.floor(i / 100)).padStart(2, "0")}:${String(i % 100).padStart(2, "0")}`,
      kind: "air",
    }));
    expect(
      typeof changeMutes(many, {
        sensorMac: MAC,
        kind: "climate",
        muted: true,
      }),
    ).toBe("string");
  });
});
