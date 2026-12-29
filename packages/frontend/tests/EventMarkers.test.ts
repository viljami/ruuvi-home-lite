import { describe, expect, it, vi } from "vitest";
import {
  drawMarkers,
  markerAt,
  placeMarkers,
  type EventMarker,
} from "../src/components/chart/EventMarkers.js";

const area = {
  left: 100,
  right: 500,
  y: 12,
  x: (timestamp: number) => 100 + timestamp, // one pixel per second from 0
  colorOf: (mac: string) => (mac === "unknown" ? null : `#${mac}`),
};
const marker = (changes: Partial<EventMarker> = {}): EventMarker => ({
  id: "e1",
  sensorMac: "aa",
  start: 50,
  end: 110,
  open: true,
  ...changes,
});

describe("event markers", () => {
  it("are placed by time, in the sensor's colour", () => {
    expect(placeMarkers([marker()], area)).toEqual([
      { id: "e1", x: 150, xEnd: 210, y: 12, color: "#aa", open: true },
    ]);
  });

  it.each([
    ["ended before the chart begins", { start: -200, end: -100 }, 0],
    ["begins after the chart ends", { start: 600, end: 700 }, 0],
    ["is of a sensor the chart does not draw", { sensorMac: "unknown" }, 0],
    ["began before the chart and is still in it", { start: -50, end: 20 }, 1],
  ])("an event that %s", (_name, changes, count) => {
    const placed = placeMarkers([marker(changes)], area);
    expect(placed).toHaveLength(count);
    if (count) expect(placed[0]).toMatchObject({ x: 100, xEnd: 120 });
  });

  it("are found under a finger, the nearest first", () => {
    const placed = placeMarkers(
      [marker(), marker({ id: "e2", start: 70, end: 80 })],
      area,
    );
    expect(markerAt(placed, 152, 20)).toBe("e1");
    expect(markerAt(placed, 172, 10)).toBe("e2"); // on both lines, nearer e2's start
    expect(markerAt(placed, 200, 12)).toBe("e1"); // on its line
    expect(markerAt(placed, 300, 12)).toBeNull();
    expect(markerAt(placed, 152, 60)).toBeNull();
  });

  // Two events that began at about the same time share a spot.
  it.each([
    ["the first is resolved", [false, true], 50, "e2"],
    ["the second is resolved", [true, false], 50, "e1"],
    ["the first, a little closer, is resolved", [false, true], 56, "e2"],
    ["both are open", [true, true], 50, "e2"],
    ["both are resolved", [false, false], 50, "e2"],
  ])("on one spot, when %s: a tap opens the one on top", (_n, open, at, id) => {
    const placed = placeMarkers(
      [
        marker({ open: open[0]! }),
        marker({ id: "e2", start: at, open: open[1]! }),
      ],
      area,
    );
    expect(placed.at(-1)!.id).toBe(id);
    expect(markerAt(placed, 150, 12)).toBe(id);
  });

  it("are told apart when both are open and one is closer", () => {
    const placed = placeMarkers(
      [marker(), marker({ id: "e2", start: 56 })],
      area,
    );
    expect(markerAt(placed, 150, 12)).toBe("e1");
    expect(markerAt(placed, 156, 12)).toBe("e2");
  });

  it("have their lines under every diamond, so a hollow one stays hollow", () => {
    const calls: string[] = [];
    const ctx = new Proxy(
      {},
      {
        get: (_target, name) => vi.fn(() => calls.push(String(name))),
        set: () => true,
      },
    ) as CanvasRenderingContext2D;
    const placed = placeMarkers(
      [marker({ open: false }), marker({ id: "e2", start: 20 })],
      area,
    );
    drawMarkers(ctx, placed, "#000");
    expect(calls.filter((c) => c === "fill" || c === "stroke")).toEqual([
      "stroke",
      "stroke",
      ...["fill", "stroke", "fill", "stroke"],
    ]);
  });
});
