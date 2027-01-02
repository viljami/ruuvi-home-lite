import type { AirNumber } from "../../types/index.js";
import { SavedList } from "../../utils/SavedList.js";

// What the chart can draw, and which of it is on. The choice is
// remembered in the browser; the defaults are for a device with none.

// A lane of the Air strip: a value the sensor sends, or Ruuvi's air quality
// score worked out from its CO2 and PM2.5.
export type AirLaneKey = AirNumber | "airScore";

export type ChartMetric = "temperature" | "humidity" | AirLaneKey;

export type MarkerShape = "circle" | "square" | "triangle" | "diamond";

export interface AirMetricInfo {
  key: AirLaneKey;
  label: string;
  unit: string;
  decimals: number;
  marker: MarkerShape;
}

// In the order the chips and the chart's Air lanes show them.
export const AIR_METRICS: readonly AirMetricInfo[] = [
  { key: "airScore", label: "Air", unit: "", decimals: 0, marker: "diamond" },
  { key: "co2", label: "CO₂", unit: "ppm", decimals: 0, marker: "circle" },
  { key: "pm1", label: "PM1", unit: "µg/m³", decimals: 1, marker: "square" },
  { key: "pm25", label: "PM2.5", unit: "µg/m³", decimals: 1, marker: "square" },
  { key: "pm4", label: "PM4", unit: "µg/m³", decimals: 1, marker: "square" },
  { key: "pm10", label: "PM10", unit: "µg/m³", decimals: 1, marker: "square" },
  { key: "vocIndex", label: "VOC", unit: "", decimals: 0, marker: "triangle" },
  { key: "noxIndex", label: "NOx", unit: "", decimals: 0, marker: "triangle" },
  {
    key: "luminosity",
    label: "Lux",
    unit: "lx",
    decimals: 0,
    marker: "diamond",
  },
];

export const METRIC_LABELS: Readonly<Record<ChartMetric, string>> = {
  temperature: "Temp",
  humidity: "Humidity",
  ...(Object.fromEntries(AIR_METRICS.map((m) => [m.key, m.label])) as Record<
    AirLaneKey,
    string
  >),
};

// Temperature and humidity, as before, and the two values a Ruuvi Air's
// card shows.
const DEFAULT_METRICS: readonly ChartMetric[] = [
  "temperature",
  "humidity",
  "co2",
  "pm25",
];

const isChartMetric = (key: string): key is ChartMetric =>
  Object.hasOwn(METRIC_LABELS, key);

export class MetricSelection {
  private readonly saved = new SavedList("ruuvi-chart-metrics");
  private readonly on = new Set<ChartMetric>(
    this.saved.read()?.filter(isChartMetric) ?? DEFAULT_METRICS,
  );

  has(metric: ChartMetric): boolean {
    return this.on.has(metric);
  }

  toggle(metric: ChartMetric): void {
    if (!this.on.delete(metric)) {
      this.on.add(metric);
    }
    this.saved.write([...this.on]);
  }

  // The Air metrics that are on, in chart order.
  airMetrics(): AirMetricInfo[] {
    return AIR_METRICS.filter((metric) => this.on.has(metric.key));
  }
}
