import { afterEach, beforeEach, expect, it, vi } from "vitest";

let resized: () => void;
const observe = vi.fn();
const disconnect = vi.fn();

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe = observe;
      disconnect = disconnect;
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => vi.unstubAllGlobals());

it("fits the graph to its space when the header or footer grows", async () => {
  await import("../src/components/chart/ChartElement/ChartElement.js");
  const chart = document.createElement("chart-element");
  let height = 700;
  Object.defineProperty(chart, "clientHeight", { get: () => height });
  Object.defineProperty(chart, "clientWidth", { value: 390 });
  document.body.append(chart);
  expect(observe).toHaveBeenCalledWith(chart);

  const canvas = chart.querySelector("canvas")!;
  const before = parseInt(canvas.style.height);
  height = 600;
  resized();
  expect(parseInt(canvas.style.height)).toBe(before - 100);

  chart.remove();
  expect(disconnect).toHaveBeenCalled();
});
