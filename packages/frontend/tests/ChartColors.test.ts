import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  UNKNOWN_SENSOR_COLOR,
  type AggregatedSensorData,
} from "@ruuvi-home/shared";
import type { ChartElement } from "../src/components/chart/ChartElement/ChartElement.js";

const drawLine = vi.hoisted(() => vi.fn());
vi.mock("../src/components/chart/LinePainter.js", async (original) => ({
  ...(await original<object>()),
  drawLine,
}));

const [A, B, C] = ["aa:01", "aa:02", "aa:03"] as const;
const COLORS = new Map<string, string>([
  [A, "#0000ff"],
  [B, "#ff0000"],
  [C, "#00ff00"],
]);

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
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function chartWith(colors: Map<string, string>, withData: string[]) {
  await import("../src/components/chart/ChartElement/ChartElement.js");
  const chart = document.createElement("chart-element") as ChartElement;
  Object.defineProperty(chart, "clientHeight", { value: 600 });
  Object.defineProperty(chart, "clientWidth", { value: 800 });
  document.body.append(chart);
  const timestamp = Math.floor(Date.now() / 1000) - 600;
  chart.updateData(
    withData.map((sensorMac): AggregatedSensorData => ({
      sensorMac,
      timestamp,
      avgTemperature: 20,
      minTemperature: 20,
      maxTemperature: 20,
      avgHumidity: null,
      minHumidity: null,
      maxHumidity: null,
      count: 1,
      isAggregated: true,
    })),
    86400,
  );
  chart.setSensorColors(colors);
  return chart;
}

// The colours of the lines in one redraw; `wide` is the highlighted ones.
function redraw(action: () => void) {
  drawLine.mockClear();
  action();
  const styles = drawLine.mock.calls.map(
    (call) => call[2] as { color: string; width: number },
  );
  return {
    all: styles.map((s) => s.color).sort(),
    wide: styles.filter((s) => s.width === 3).map((s) => s.color),
  };
}

it.each([
  { name: "every sensor has data", data: [A, B, C] },
  { name: "the first sensor has none", data: [B, C] },
  { name: "only one sensor has data", data: [C] },
])(
  "draws each line in its sensor's own colour when $name",
  async ({ data }) => {
    const chart = await chartWith(COLORS, data);
    for (const mac of data) {
      const color = COLORS.get(mac);
      expect(redraw(() => chart.setHoveredSensor(mac)).wide).toEqual([color]);
      chart.setHoveredSensor(null);
      expect(redraw(() => chart.toggleSensor(mac)).wide).toEqual([color]);
      chart.toggleSensor(mac);
    }
  },
);

it("highlights no line for a sensor without data", async () => {
  const chart = await chartWith(COLORS, [B, C]);
  expect(redraw(() => chart.setHoveredSensor(A)).wide).toEqual([]);
});

it("draws a line gray until its sensor's colour is known", async () => {
  const chart = await chartWith(new Map(), [B]);
  expect(redraw(() => chart.setHoveredSensor(null)).all).toEqual([
    UNKNOWN_SENSOR_COLOR,
  ]);
  expect(redraw(() => chart.setSensorColors(COLORS)).all).toEqual(["#ff0000"]);
});
