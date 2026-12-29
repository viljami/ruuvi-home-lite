import { describe, expect, it } from "vitest";
import { laneScale } from "../src/components/chart/AirLaneScale.js";

describe("an Air lane's scale", () => {
  it("is nothing without values", () => {
    expect(laneScale("co2", [])).toBeNull();
  });

  it.each([
    ["co2", [450, 620], 400, 1000, ["fair"]],
    ["co2", [450, 1500], 400, 1575, ["fair", "poor"]],
    ["co2", [380, 500], 380, 1000, ["fair"]],
    ["pm25", [1, 3], 0, 15, ["fair"]],
    ["pm25", [1, 40], 0, 42, ["fair", "poor"]],
    ["airScore", [20, 99], 0, 100, ["fair", "poor", "very-poor"]],
  ] as const)(
    "keeps %s with %j on a fixed scale and tints what is worse than good",
    (key, values, min, max, grades) => {
      const scale = laneScale(key, values)!;
      expect(scale.min).toBe(min);
      expect(scale.max).toBeCloseTo(max);
      expect(scale.tints.map((tint) => tint.grade)).toEqual(grades);
      for (const tint of scale.tints) {
        expect(tint.from).toBeGreaterThanOrEqual(scale.min);
        expect(tint.to).toBeLessThanOrEqual(scale.max);
      }
    },
  );

  it.each([
    ["vocIndex", [80, 120], 100, 200],
    ["vocIndex", [80, 400], 100, 420],
    ["noxIndex", [1, 2], 1, 10],
  ] as const)(
    "marks the usual level of %s with %j",
    (key, values, usual, max) => {
      expect(laneScale(key, values)).toMatchObject({ min: 0, max, usual });
    },
  );

  it("fits the other lanes to their values, never below zero", () => {
    expect(laneScale("luminosity", [0, 100])).toEqual({
      min: 0,
      max: 110,
      tints: [],
    });
    expect(laneScale("pm10", [5, 5])).toEqual({
      min: 4.5,
      max: 5.5,
      tints: [],
    });
  });
});
