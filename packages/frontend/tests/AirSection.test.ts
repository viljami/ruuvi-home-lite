import { describe, expect, it } from "vitest";
import {
  airRows,
  airSection,
  daySummary,
  localDayStart,
} from "../src/components/AirSection/AirSection.js";

const hours = (changes: object) => ({
  excellent: 0,
  good: 0,
  fair: 0,
  poor: 0,
  "very-poor": 0,
  ...changes,
});

describe("a Ruuvi Air's section", () => {
  it("is not there for a RuuviTag", () => {
    expect(airSection({}, null)).toBeNull();
    expect(airSection({ vocIndex: 100 }, null)).toBeNull();
  });

  it("grades the air now as the Ruuvi app does", () => {
    expect(airRows({ co2: 1100, pm25: 3, vocIndex: 180, noxIndex: 1 })).toEqual(
      [
        ["Air quality", "Fair (63 of 100)"],
        ["CO₂", "Fair, 1100 ppm"],
        ["Fine particles", "Excellent, 3.0 µg/m³"],
        ["Gases (VOC)", "more than usual (180, usual is 100)"],
        ["Nitrogen oxides", "as usual (1, usual is 1)"],
      ],
    );
  });

  it("grades a sensor with CO2 only, without a score", () => {
    expect(airRows({ co2: 500 })).toEqual([
      ["Air quality", "Excellent"],
      ["CO₂", "Excellent, 500 ppm"],
    ]);
  });

  it("says when the sensor is calibrating, and does not grade it", () => {
    const element = airSection({ co2: 900, pm25: 2, calibrating: true }, null)!;
    expect(element.textContent).toContain("calibrating");
    expect(element.textContent).not.toContain("Air quality");
  });

  it.each([
    [hours({ good: 24 }), "good all day"],
    [hours({ good: 20, fair: 3, poor: 1 }), "3 h fair, 1 h poor"],
    [hours({ fair: 0.5 }), "30 min fair"],
  ])("sums up a day of %j as %s", (dayHours, words) => {
    expect(
      daySummary({ dayStart: 0, measured: 24, worst: "good", hours: dayHours }),
    ).toBe(words);
  });

  it("draws one bar per day, newest first, each grade by its hours", () => {
    const today = localDayStart(1_800_000_000);
    const yesterday = localDayStart(today - 3600);
    const element = airSection(
      { co2: 600, pm25: 2 },
      {
        bucketSeconds: 3600,
        points: [
          { timestamp: yesterday + 3600, score: 95 },
          { timestamp: today + 3600, score: 95 },
          { timestamp: today + 7200, score: 60 },
          { timestamp: today + 10800, score: 60 },
        ],
      },
    )!;
    const bars = [...element.querySelectorAll<HTMLElement>(".air-day-bar")];
    expect(bars.map((bar) => bar.getAttribute("aria-label"))).toEqual([
      "2 h fair",
      "good all day",
    ]);
    const parts = [...bars[0]!.querySelectorAll<HTMLElement>("span")];
    expect(parts.map((part) => part.dataset.grade)).toEqual([
      "excellent",
      "fair",
    ]);
    expect(parseFloat(parts[0]!.style.width)).toBeCloseTo(100 / 24, 3);
    expect(parseFloat(parts[1]!.style.width)).toBeCloseTo(200 / 24, 3);
    expect(
      [...element.querySelectorAll(".air-legend > span")].map(
        (item) => item.textContent,
      ),
    ).toEqual(["Excellent", "Fair"]);
    expect(
      [...element.querySelectorAll(".air-day-words")].map((w) => w.textContent),
    ).toEqual(["2 h fair", ""]);
  });
});
