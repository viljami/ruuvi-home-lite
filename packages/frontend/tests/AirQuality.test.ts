import { describe, expect, it } from "vitest";
import { airSummary, co2Level } from "../src/utils/AirQuality.js";

describe("airSummary", () => {
  it("is null for a RuuviTag", () => {
    expect(airSummary({})).toBeNull();
    expect(airSummary({ co2: null, pm25: null })).toBeNull();
  });

  it("shows CO2 and PM2.5, with every value in the tooltip", () => {
    const summary = airSummary({
      co2: 650,
      pm1: 2,
      pm25: 3.14,
      pm4: 3.5,
      pm10: 4,
      vocIndex: 100,
      noxIndex: 1,
      luminosity: 120.4,
      calibrating: false,
    });
    expect(summary).toEqual({
      text: "CO₂ 650 · PM2.5 3.1",
      title: [
        "CO₂ 650 ppm",
        "PM1.0 2.0 µg/m³",
        "PM2.5 3.1 µg/m³",
        "PM4.0 3.5 µg/m³",
        "PM10 4.0 µg/m³",
        "VOC index 100",
        "NOx index 1",
        "Light 120 lx",
      ].join("\n"),
      co2Level: "good",
    });
  });

  it("says when the sensors are still calibrating", () => {
    const summary = airSummary({ co2: 1200, calibrating: true });
    expect(summary?.text).toBe("CO₂ 1200 · calibrating");
    expect(summary?.title).toContain("calibrating");
  });

  it("falls back to another value when CO2 and PM2.5 are missing", () => {
    expect(airSummary({ vocIndex: 120 })).toMatchObject({
      text: "VOC index 120",
      co2Level: null,
    });
  });
});

describe("co2Level", () => {
  it.each([
    [400, "good"],
    [999, "good"],
    [1000, "elevated"],
    [1499, "elevated"],
    [1500, "high"],
  ])("grades %i ppm as %s", (ppm, level) => {
    expect(co2Level(ppm)).toBe(level);
  });
});
