import { beforeEach, describe, expect, it, vi } from "vitest";
import { MetricChips } from "../src/components/MetricChips/MetricChips.js";
import { MetricSelection } from "../src/components/chart/ChartMetrics.js";

const chips = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLButtonElement>(".metric-chip")].map(
    (chip) => [chip.textContent, chip.getAttribute("aria-pressed")],
  );

describe("MetricChips", () => {
  beforeEach(() => localStorage.clear());

  it("shows temperature and humidity until a sensor has Air values", () => {
    const container = document.createElement("div");
    const selection = new MetricSelection();
    const metricChips = new MetricChips(container, selection, () => {});
    expect(chips(container)).toEqual([
      ["Temp", "true"],
      ["Humidity", "true"],
    ]);

    metricChips.setAvailableAir(new Set(["vocIndex", "co2"]));
    expect(chips(container)).toEqual([
      ["Temp", "true"],
      ["Humidity", "true"],
      ["CO₂", "true"],
      ["VOC", "false"],
    ]);
  });

  it("toggles a metric and tells the chart", () => {
    const container = document.createElement("div");
    const selection = new MetricSelection();
    const onChange = vi.fn();
    new MetricChips(container, selection, onChange);
    container.querySelector<HTMLButtonElement>(".metric-chip")!.click();
    expect(selection.has("temperature")).toBe(false);
    expect(chips(container)[0]).toEqual(["Temp", "false"]);
    expect(onChange).toHaveBeenCalledOnce();
  });
});
