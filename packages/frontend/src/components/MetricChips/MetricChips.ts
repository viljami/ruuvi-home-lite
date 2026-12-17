import type { AirNumber } from "../../types/index.js";
import {
  AIR_METRICS,
  METRIC_LABELS,
  type ChartMetric,
  type MetricSelection,
} from "../chart/ChartMetrics.js";
import "./MetricChips.css";

// The header's chips that turn the chart's metrics on and off: temperature
// and humidity always, and each Ruuvi Air value once some sensor has it.
// Any mix can be on; the choice lasts until the page is reloaded.
export class MetricChips {
  private available: AirNumber[] = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly selection: MetricSelection,
    private readonly onChange: () => void,
  ) {
    this.container.setAttribute("role", "group");
    this.container.setAttribute("aria-label", "Chart values");
    this.render();
  }

  // Shows the chips of the Air values the chart has data for.
  setAvailableAir(available: ReadonlySet<AirNumber>): void {
    const next = AIR_METRICS.map((m) => m.key).filter((k) => available.has(k));
    if (next.join() === this.available.join()) return;
    this.available = next;
    this.render();
  }

  private render(): void {
    const metrics: ChartMetric[] = [
      "temperature",
      "humidity",
      ...this.available,
    ];
    this.container.replaceChildren(...metrics.map((m) => this.chip(m)));
  }

  private chip(metric: ChartMetric): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "metric-chip";
    button.dataset.metric = metric;
    button.setAttribute("aria-pressed", String(this.selection.has(metric)));
    const marker = document.createElement("span");
    marker.className = "metric-marker";
    marker.dataset.shape =
      AIR_METRICS.find((m) => m.key === metric)?.marker ??
      (metric === "humidity" ? "dotted" : "line");
    button.append(marker, METRIC_LABELS[metric]);
    button.addEventListener("click", () => {
      this.selection.toggle(metric);
      button.setAttribute("aria-pressed", String(this.selection.has(metric)));
      this.onChange();
    });
    return button;
  }
}
