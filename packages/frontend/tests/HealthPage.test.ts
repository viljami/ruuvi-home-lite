import { describe, expect, it, vi } from "vitest";
import type { HealthReport, SensorHealth } from "@ruuvi-home/shared";
import {
  byReception,
  healthRows,
  healthSection,
  problemCount,
  renderHealthPage,
} from "../src/components/HealthPage/HealthPage.js";

const NOW = 1_000_000;
const sensor = (changes: Partial<SensorHealth> = {}): SensorHealth => ({
  sensorMac: "aa",
  lastSeen: NOW - 20,
  temperature: 21,
  batteryVoltage: 2950,
  rssi: -62,
  received: 0.97,
  issues: [],
  ...changes,
});
const lowBattery = {
  kind: "battery-low" as const,
  title: "Battery low (2.18 V)",
  advice: "Replace the battery soon.",
};
const report = (
  sensors: SensorHealth[],
  gatewaySilentSince: number | null = null,
): HealthReport => ({ generatedAt: NOW, gatewaySilentSince, sensors });

const page = (
  health: HealthReport,
  more: {
    historyUpdatePercent?: number;
    onOpenSensor?: (mac: string) => void;
  } = {},
) =>
  renderHealthPage({
    report: health,
    nameOf: (mac) => `Sensor ${mac}`,
    onOpenSensor: more.onOpenSensor ?? (() => {}),
    historyUpdatePercent: more.historyUpdatePercent,
    now: NOW,
  });

describe("health of one sensor", () => {
  it("shows what is known, in words", () => {
    expect(healthRows(sensor(), NOW)).toEqual([
      ["Last heard", "just now"],
      ["Battery", "2.95 V"],
      ["Signal", "strong (-62 dBm)"],
      ["Readings heard", "97 %"],
    ]);
    expect(
      healthRows(
        sensor({
          lastSeen: NOW - 7200,
          batteryVoltage: null,
          rssi: null,
          received: null,
        }),
        NOW,
      ),
    ).toEqual([["Last heard", "2 h ago"]]);
  });

  it("puts the problems, with what to do, above the numbers", () => {
    const section = healthSection(sensor({ issues: [lowBattery] }), NOW);
    const issue = section.querySelector(".health-issue")!;
    expect(issue.textContent).toBe(
      "Battery low (2.18 V)Replace the battery soon.",
    );
    expect(
      issue.compareDocumentPosition(section.querySelector("dl")!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("health page", () => {
  it.each([
    [null, 0],
    [report([sensor()]), 0],
    [
      report([sensor({ issues: [lowBattery] }), sensor({ sensorMac: "bb" })]),
      1,
    ],
    [report([sensor(), sensor({ sensorMac: "bb" })], NOW - 3600), 1],
  ])("counts what needs attention", (health, count) => {
    expect(problemCount(health)).toBe(count);
  });

  it("says so when nothing is wrong", () => {
    expect(page(report([sensor()])).textContent).toContain(
      "Nothing. Every sensor is heard",
    );
  });

  it("lists the sensors that need attention, and opens one when tapped", () => {
    const onOpenSensor = vi.fn();
    const element = page(
      report([sensor({ issues: [lowBattery] }), sensor({ sensorMac: "bb" })]),
      { onOpenSensor },
    );
    const first = element.querySelector<HTMLButtonElement>("section button")!;
    expect(first.textContent).toBe("Sensor aaBattery low (2.18 V)");
    first.click();
    expect(onOpenSensor).toHaveBeenCalledWith("aa");
  });

  it("blames the gateway when everything stopped together", () => {
    const text = page(
      report([sensor(), sensor({ sensorMac: "bb" })], NOW - 7200),
    ).textContent!;
    expect(text).toContain("No readings from any sensor for 2 h");
    expect(text).toContain("Ruuvi Gateway");
  });

  it("orders reception weakest first, without sensors that report none", () => {
    const sensors = [
      sensor({ sensorMac: "a", rssi: -60 }),
      sensor({ sensorMac: "b", rssi: -93, received: 0.3 }),
      sensor({ sensorMac: "c", rssi: null }),
    ];
    expect(byReception(sensors).map((s) => s.sensorMac)).toEqual(["b", "a"]);
    expect(page(report(sensors)).textContent).toContain(
      "Sensor bweak, -93 dBm, 30 % heard",
    );
  });

  it("mentions an update of older readings only while it runs", () => {
    expect(page(report([sensor()])).textContent).not.toContain("upgrade");
    expect(
      page(report([sensor()]), { historyUpdatePercent: 43 }).textContent,
    ).toContain("43 % done");
  });
});
