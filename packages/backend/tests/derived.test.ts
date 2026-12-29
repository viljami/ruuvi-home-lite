import { describe, expect, it } from "vitest";
import {
  absoluteHumidity,
  airQualityScore,
  cleanTags,
  dewPoint,
  gradeOfCo2,
  gradeOfPm25,
  gradeOfScore,
  humidityAt,
  suggestTag,
  worseGrade,
} from "@ruuvi-home/shared";

describe("dew point and absolute humidity", () => {
  it.each([
    [20, 50, 9.26, 8.62],
    [21.5, 40, 7.32, 7.53],
    [-10, 80, -12.8, 1.89],
    [25, 100, 25, 23.0],
  ])("at %i °C and %i %%", (temperature, humidity, dew, absolute) => {
    expect(dewPoint(temperature, humidity)).toBeCloseTo(dew, 2);
    expect(absoluteHumidity(temperature, humidity)).toBeCloseTo(absolute, 1);
  });

  it.each([
    ["no moisture", 20, 0],
    ["more than saturated", 20, 101],
    ["not a number", 20, Number.NaN],
  ])("has none for %s", (_name, temperature, humidity) => {
    expect(dewPoint(temperature, humidity)).toBeNull();
    expect(absoluteHumidity(temperature, humidity)).toBeNull();
  });

  it("tells how humid the same air is at a colder surface", () => {
    expect(humidityAt(9.26, 20)).toBeCloseTo(50, 0);
    expect(humidityAt(9.26, 12)).toBeCloseTo(83.3, 0);
    expect(humidityAt(9.26, 5)).toBeGreaterThan(100);
  });
});

describe("Ruuvi's air quality score", () => {
  it.each([
    [420, 0, 100, "excellent"],
    [300, 0, 100, "excellent"],
    [600, 6, 86.16, "good"],
    [800, 12, 71.56, "fair"],
    [1000, 5, 68.04, "fair"],
    [1400, 30, 27.77, "poor"],
    [2100, 55, 0, "very-poor"],
    [5000, 100, 0, "very-poor"],
  ])("CO2 %i ppm and PM2.5 %i give %f (%s)", (co2, pm25, score, grade) => {
    expect(airQualityScore(co2, pm25)).toBe(score);
    expect(gradeOfScore(score)).toBe(grade);
  });

  it.each([
    [null, 5],
    [500, undefined],
    [Number.NaN, 5],
  ])("has none without both values (%s, %s)", (co2, pm25) => {
    expect(airQualityScore(co2, pm25)).toBeNull();
  });

  it.each([
    [89.5, "excellent"],
    [89.4, "good"],
    [79.5, "good"],
    [49.5, "fair"],
    [9.5, "poor"],
    [9.4, "very-poor"],
  ])("grades a score of %f as %s", (score, grade) => {
    expect(gradeOfScore(score)).toBe(grade);
  });

  it.each([
    [600, "excellent"],
    [601, "good"],
    [800, "good"],
    [1400, "fair"],
    [2100, "poor"],
    [2101, "very-poor"],
  ])("grades %i ppm of CO2 as %s", (ppm, grade) => {
    expect(gradeOfCo2(ppm)).toBe(grade);
  });

  it.each([
    [6, "excellent"],
    [12, "good"],
    [30, "fair"],
    [55, "poor"],
    [55.1, "very-poor"],
  ])("grades PM2.5 of %f as %s", (value, grade) => {
    expect(gradeOfPm25(value)).toBe(grade);
  });

  it("takes the worse of two grades", () => {
    expect(worseGrade("good", "poor")).toBe("poor");
    expect(worseGrade("fair", null)).toBe("fair");
    expect(worseGrade(null, null)).toBeNull();
  });
});

describe("sensor tags", () => {
  it.each([
    [
      ["Outdoor", " outdoor ", "Living Room"],
      ["outdoor", "living-room"],
    ],
    [
      ["<script>", 5, "", "sauna"],
      ["script", "sauna"],
    ],
    ["outdoor", []],
    [
      Array.from({ length: 20 }, (_, i) => `t${i}`),
      ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"],
    ],
  ])("cleans %j", (tags, clean) => {
    expect(cleanTags(tags)).toEqual(clean);
  });

  it.each([
    ["ulko", "outdoor"],
    ["Ulkolämpötila", "outdoor"],
    ["Outside north", "outdoor"],
    ["Sauna", "sauna"],
    ["Olohuone", "living"],
    ["Työhuone", null],
  ])("suggests a tag for a sensor named %s", (name, tag) => {
    expect(suggestTag(name)).toBe(tag);
  });
});
