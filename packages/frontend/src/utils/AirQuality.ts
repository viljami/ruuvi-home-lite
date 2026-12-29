import {
  AIR_GRADE_LABELS,
  airQualityScore,
  gradeOfCo2,
  gradeOfPm25,
  gradeOfScore,
  type AirGrade,
} from "@ruuvi-home/shared";
import type { AirQuality } from "../types/index.js";

// The short air quality line of a Ruuvi Air's sensor card: CO2 and PM2.5,
// the two values that move most with ventilation, with every value in the
// tooltip. The air is graded as the Ruuvi app grades it, and the card says
// the grade only when it is worse than good.

export interface AirSummary {
  text: string;
  title: string;
  grade: AirGrade | null;
}

// Ruuvi's grade of the air: of the score when the sensor has both CO2 and
// PM2.5, else of the one it has. Null while the sensors calibrate.
export function airGrade(air: AirQuality): AirGrade | null {
  if (air.calibrating) return null;
  const score = airQualityScore(air.co2, air.pm25);
  if (score !== null) return gradeOfScore(score);
  if (has(air.co2)) return gradeOfCo2(air.co2);
  if (has(air.pm25)) return gradeOfPm25(air.pm25);
  return null;
}

export const isBelowGood = (grade: AirGrade | null): boolean =>
  grade !== null && grade !== "excellent" && grade !== "good";

const has = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

const format = (value: number, decimals = 0) => value.toFixed(decimals);

// Null for a RuuviTag, or an Air that sent none of the values.
export function airSummary(air: AirQuality): AirSummary | null {
  const parts: string[] = [];
  const details: string[] = [];
  if (has(air.co2)) {
    parts.push(`CO₂ ${format(air.co2)}`);
    details.push(`CO₂ ${format(air.co2)} ppm`);
  }
  if (has(air.pm25)) {
    parts.push(`PM2.5 ${format(air.pm25, 1)}`);
  }
  for (const [label, value] of [
    ["PM1.0", air.pm1],
    ["PM2.5", air.pm25],
    ["PM4.0", air.pm4],
    ["PM10", air.pm10],
  ] as const) {
    if (has(value)) details.push(`${label} ${format(value, 1)} µg/m³`);
  }
  if (has(air.vocIndex)) details.push(`VOC index ${format(air.vocIndex)}`);
  if (has(air.noxIndex)) details.push(`NOx index ${format(air.noxIndex)}`);
  if (has(air.luminosity)) details.push(`Light ${format(air.luminosity)} lx`);
  if (details.length === 0) {
    return null;
  }
  if (air.calibrating) {
    parts.push("calibrating");
    details.push("Sensors calibrating: values may be off");
  }
  const grade = airGrade(air);
  if (grade) details.unshift(`Air quality: ${AIR_GRADE_LABELS[grade]}`);
  if (isBelowGood(grade)) parts.unshift(AIR_GRADE_LABELS[grade!]);
  return {
    text: parts.join(" · ") || details[0]!,
    title: details.join("\n"),
    grade,
  };
}
