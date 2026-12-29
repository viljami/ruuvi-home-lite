import { describe, expect, it } from "vitest";
import {
  batteryLowLimit,
  gatewaySilentSince,
  healthReport,
  isBatteryLow,
  roughDuration,
  sensorIssues,
  signalWords,
  type SensorFacts,
} from "@ruuvi-home/shared";

const NOW = 1_000_000;
const healthy: SensorFacts = {
  sensorMac: "aa",
  lastSeen: NOW - 10,
  temperature: 21,
  batteryVoltage: 2950,
  rssi: -60,
  received: 0.97,
};
const kinds = (facts: Partial<SensorFacts>, gatewaySilent = false) =>
  sensorIssues({ ...healthy, ...facts }, NOW, gatewaySilent).map(
    (issue) => issue.kind,
  );

describe("battery", () => {
  it.each([
    [21, 2500],
    [0, 2500],
    [-0.1, 2300],
    [-19.9, 2300],
    [-20, 2000],
    [null, 2500],
  ])("at %s °C is low below %i mV", (temperature, limit) => {
    expect(batteryLowLimit(temperature)).toBe(limit);
    expect(isBatteryLow(limit - 1, temperature)).toBe(true);
    expect(isBatteryLow(limit, temperature)).toBe(false);
  });

  it("is not low when the sensor reports none", () => {
    expect(isBatteryLow(null, 21)).toBe(false);
  });
});

describe("sensorIssues", () => {
  it("finds nothing wrong with a healthy sensor", () => {
    expect(kinds({})).toEqual([]);
    expect(kinds({ rssi: null, received: null, batteryVoltage: null })).toEqual(
      [],
    );
  });

  it.each([
    ["silent for 31 minutes", { lastSeen: NOW - 31 * 60 }, ["silent"]],
    ["silent for 29 minutes", { lastSeen: NOW - 29 * 60 }, []],
    ["a low battery", { batteryVoltage: 2400 }, ["battery-low"]],
    ["a cold but good battery", { batteryVoltage: 2400, temperature: -5 }, []],
    ["a weak signal", { rssi: -90 }, ["weak-signal"]],
    ["few readings heard", { received: 0.3 }, ["rare-readings"]],
    // One placement problem, said once.
    [
      "few readings and a weak signal",
      { received: 0.3, rssi: -92 },
      ["rare-readings"],
    ],
    [
      "silent with a low battery",
      { lastSeen: NOW - 7200, batteryVoltage: 2100 },
      ["silent", "battery-low"],
    ],
  ])("for %s", (_name, facts, expected) => {
    expect(kinds(facts)).toEqual(expected);
  });

  it("does not blame a sensor for the gateway's silence", () => {
    expect(kinds({ lastSeen: NOW - 7200 }, true)).toEqual([]);
  });

  it("says what to do", () => {
    const [silent] = sensorIssues(
      { ...healthy, lastSeen: NOW - 3 * 3600, batteryVoltage: 2100 },
      NOW,
      false,
    );
    expect(silent).toMatchObject({
      title: "No readings for 3 h",
      advice: "Its battery was low: replace the battery.",
    });
    const [rare] = sensorIssues({ ...healthy, received: 0.314 }, NOW, false);
    expect(rare!.title).toBe("The gateway hears only 31 % of its readings");
    expect(rare!.advice).toMatch(/closer/);
  });
});

describe("the gateway", () => {
  const at = (mac: string, ago: number): SensorFacts => ({
    ...healthy,
    sensorMac: mac,
    lastSeen: NOW - ago,
  });

  it.each([
    ["all stopped together", [at("a", 3600), at("b", 3610)], NOW - 3600],
    ["one still heard", [at("a", 3600), at("b", 10)], null],
    ["a single sensor", [at("a", 3600)], null],
    ["stopped at different times", [at("a", 3600), at("b", 90_000)], null],
    [
      "one had stopped long before the others",
      [at("a", 3600), at("b", 3620), at("c", 90_000)],
      NOW - 3600,
    ],
  ])("when %s", (_name, facts, since) => {
    expect(gatewaySilentSince(facts, NOW)).toBe(since);
  });

  it("reports the gateway once, and still the sensor that was gone before", () => {
    const report = healthReport(
      [at("b", 3620), at("a", 3600), at("c", 90_000)],
      NOW,
    );
    expect(report.gatewaySilentSince).toBe(NOW - 3600);
    expect(report.sensors.map((s) => [s.sensorMac, s.issues.length])).toEqual([
      ["a", 0],
      ["b", 0],
      ["c", 1],
    ]);
  });
});

describe("words", () => {
  it.each([
    [59, "1 min"],
    [1800, "30 min"],
    [3 * 3600, "3 h"],
    [47 * 3600, "47 h"],
    [3 * 86_400, "3 days"],
  ])("%i seconds is %s", (seconds, text) => {
    expect(roughDuration(seconds)).toBe(text);
  });

  it.each([
    [-55, "strong"],
    [-70, "strong"],
    [-80, "fair"],
    [-85, "fair"],
    [-86, "weak"],
  ])("%i dBm is %s", (rssi, word) => {
    expect(signalWords(rssi)).toBe(word);
  });
});
