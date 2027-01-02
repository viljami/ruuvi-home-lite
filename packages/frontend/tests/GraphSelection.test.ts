import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MetricSelection } from "../src/components/chart/ChartMetrics.js";
import type { ChartElement } from "../src/components/chart/ChartElement/ChartElement.js";

// A page refresh makes these objects anew; only the browser's storage stays.

beforeEach(() => localStorage.clear());

describe("the metrics chosen with the chips", () => {
  it("are the same after a refresh", () => {
    const before = new MetricSelection();
    before.toggle("humidity");
    before.toggle("vocIndex");

    const after = new MetricSelection();
    expect(after.has("temperature")).toBe(true);
    expect(after.has("humidity")).toBe(false);
    expect(after.airMetrics().map((m) => m.key)).toEqual([
      "co2",
      "pm25",
      "vocIndex",
    ]);
  });

  it("stay all off when all were turned off", () => {
    const before = new MetricSelection();
    for (const metric of ["temperature", "humidity", "co2", "pm25"] as const)
      before.toggle(metric);

    const after = new MetricSelection();
    expect(after.has("temperature")).toBe(false);
    expect(after.airMetrics()).toEqual([]);
  });
});

describe("the sensors highlighted in the graph", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    document.body.innerHTML = '<button id="clear-selection-btn"></button>';
  });
  afterEach(() => vi.unstubAllGlobals());

  const loadChart = async (): Promise<ChartElement> => {
    await import("../src/components/chart/ChartElement/ChartElement.js");
    document.querySelector("chart-element")?.remove();
    const chart = document.createElement("chart-element") as ChartElement;
    document.body.append(chart);
    return chart;
  };
  const clearButton = () => document.getElementById("clear-selection-btn")!;

  it("are the same after a refresh, and can be cleared", async () => {
    const before = await loadChart();
    before.toggleSensor("aa");
    before.toggleSensor("bb");
    before.toggleSensor("aa");

    const after = await loadChart();
    expect(after.getActiveSensors()).toEqual(["bb"]);
    expect(clearButton().style.display).toBe("inline-block");
  });

  it("stay cleared after a refresh", async () => {
    const before = await loadChart();
    before.toggleSensor("aa");
    before.clearActiveSensors();

    expect((await loadChart()).getActiveSensors()).toEqual([]);
    expect(clearButton().style.display).toBe("none");
  });
});
