import { describe, expect, it } from "vitest";
import {
  AIR_LANE_HEIGHT,
  airStripHeight,
  laneBounds,
} from "../src/components/chart/AirStrip.js";
import {
  AIR_METRICS,
  MetricSelection,
} from "../src/components/chart/ChartMetrics.js";

describe("airStripHeight", () => {
  it("is empty without Air lanes", () => {
    expect(airStripHeight(0, 400, true)).toBe(0);
  });

  it("gives each lane its height, up to half the plot", () => {
    expect(airStripHeight(2, 400, true)).toBe(2 * AIR_LANE_HEIGHT);
    expect(airStripHeight(8, 400, true)).toBe(200);
  });

  it("takes the whole plot when temperature and humidity are off", () => {
    expect(airStripHeight(1, 400, false)).toBe(400);
  });
});

describe("laneBounds", () => {
  it("pads the values' range and never goes below zero", () => {
    expect(laneBounds([400, 900])).toEqual({ min: 350, max: 950 });
    expect(laneBounds([0, 10])).toEqual({ min: 0, max: 11 });
  });

  it("opens up a single value", () => {
    expect(laneBounds([500])).toEqual({ min: 450, max: 550 });
    expect(laneBounds([0])).toEqual({ min: 0, max: 1 });
  });

  it("has no scale without values", () => {
    expect(laneBounds([])).toBeNull();
  });
});

describe("MetricSelection", () => {
  it("starts with temperature, humidity, CO₂ and PM2.5", () => {
    const selection = new MetricSelection();
    expect(selection.has("temperature")).toBe(true);
    expect(selection.has("humidity")).toBe(true);
    expect(selection.airMetrics().map((m) => m.key)).toEqual(["co2", "pm25"]);
  });

  it("turns any metric on and off, keeping the chart's order", () => {
    const selection = new MetricSelection();
    selection.toggle("temperature");
    selection.toggle("vocIndex");
    selection.toggle("pm1");
    expect(selection.has("temperature")).toBe(false);
    expect(selection.airMetrics().map((m) => m.key)).toEqual([
      "co2",
      "pm1",
      "pm25",
      "vocIndex",
    ]);
  });

  it("has a marker shape for every Air value", () => {
    expect(AIR_METRICS.map((m) => m.marker)).not.toContain(undefined);
  });
});
