import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AggregatedSensorData } from "@ruuvi-home/shared";
import type { ChartElement } from "../src/components/chart/ChartElement/ChartElement.js";

const drawLine = vi.hoisted(() => vi.fn());
vi.mock("../src/components/chart/LinePainter.js", async (original) => ({
  ...(await original<object>()),
  drawLine,
}));

const BLUE = "#4a9eff";
const RED = "#ff6b6b";
const GREEN = "#4ecdc4";
const [A, B, C] = ["aa:01", "aa:02", "aa:03"] as const;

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

async function chartWith(listed: string[], withData: string[]) {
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
  chart.setSensors(listed);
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
  { name: "every sensor has data", data: [A, B, C], mac: C, color: GREEN },
  { name: "an earlier sensor has none", data: [B, C], mac: B, color: RED },
  { name: "two earlier sensors have none", data: [C], mac: C, color: GREEN },
])(
  "highlights a line in its card's colour when $name",
  async ({ data, mac, color }) => {
    const chart = await chartWith([A, B, C], data);
    expect(redraw(() => chart.setHoveredSensor(mac)).wide).toEqual([color]);
    chart.setHoveredSensor(null);
    expect(redraw(() => chart.toggleSensor(mac)).wide).toEqual([color]);
  },
);

it("highlights no line for a listed sensor without data", async () => {
  const chart = await chartWith([A, B, C], [B, C]);
  expect(redraw(() => chart.setHoveredSensor(A)).wide).toEqual([]);
});

it("gives a sensor that is not listed a colour after the listed ones", async () => {
  const chart = await chartWith([B, C], [A, B, C]);
  expect(redraw(() => chart.setHoveredSensor(A))).toEqual({
    all: [BLUE, GREEN, RED].sort(),
    wide: [GREEN],
  });
});
