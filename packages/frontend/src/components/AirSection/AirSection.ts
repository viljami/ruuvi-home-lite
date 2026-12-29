import {
  AIR_GRADES,
  AIR_GRADE_LABELS,
  airDays,
  airQualityScore,
  gradeOfCo2,
  gradeOfPm25,
  hoursBelowGood,
  type AirDay,
  type AirGrade,
  type AirPoint,
} from "@ruuvi-home/shared";
import type { AirQuality } from "../../types/index.js";
import { airGrade } from "../../utils/AirQuality.js";
import { note, rows, section } from "../SensorPage/SensorPage.js";
import "./AirSection.css";

// A Ruuvi Air's section of its sensor page: how good the air is now, in
// Ruuvi's grades, and how long each of the last days spent in each grade.

export interface AirHistory {
  bucketSeconds: number;
  points: readonly AirPoint[];
}

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export const hasAir = (air: AirQuality): boolean =>
  isNumber(air.co2) || isNumber(air.pm25);

const label = (grade: AirGrade) => AIR_GRADE_LABELS[grade];

export function airRows(air: AirQuality): [string, string][] {
  const entries: [string, string][] = [];
  const grade = airGrade(air);
  const score = airQualityScore(air.co2, air.pm25);
  if (grade) {
    entries.push([
      "Air quality",
      score === null
        ? label(grade)
        : `${label(grade)} (${Math.round(score)} of 100)`,
    ]);
  }
  if (isNumber(air.co2)) {
    entries.push(["CO₂", `${label(gradeOfCo2(air.co2))}, ${air.co2} ppm`]);
  }
  if (isNumber(air.pm25)) {
    entries.push([
      "Fine particles",
      `${label(gradeOfPm25(air.pm25))}, ${air.pm25.toFixed(1)} µg/m³`,
    ]);
  }
  if (isNumber(air.vocIndex)) {
    entries.push(["Gases (VOC)", against(air.vocIndex, 100)]);
  }
  if (isNumber(air.noxIndex)) {
    entries.push(["Nitrogen oxides", against(air.noxIndex, 1)]);
  }
  return entries;
}

// VOC and NOx are indexes against the sensor's own last day, not amounts.
function against(index: number, usual: number): string {
  const words =
    index > usual * 1.5
      ? "more than usual"
      : index < usual * 0.5
        ? "less than usual"
        : "as usual";
  return `${words} (${Math.round(index)}, usual is ${usual})`;
}

// Midnight of the viewer's own day, in seconds.
export function localDayStart(timestamp: number): number {
  const date = new Date(timestamp * 1000);
  date.setHours(0, 0, 0, 0);
  return Math.floor(date.getTime() / 1000);
}

const hoursText = (hours: number): string =>
  hours < 1 ? `${Math.round(hours * 60)} min` : `${Math.round(hours)} h`;

// "Tue: 3 h fair, 1 h poor", or that the day was good.
export function daySummary(day: AirDay): string {
  const parts = AIR_GRADES.slice(2)
    .filter((grade) => day.hours[grade] > 0)
    .map(
      (grade) => `${hoursText(day.hours[grade])} ${label(grade).toLowerCase()}`,
    );
  return parts.length > 0 ? parts.join(", ") : "good all day";
}

function dayRow(day: AirDay): HTMLElement {
  const row = document.createElement("div");
  row.className = "air-day";
  const name = document.createElement("span");
  name.className = "air-day-name";
  name.textContent = new Date(day.dayStart * 1000).toLocaleDateString(
    undefined,
    { weekday: "short" },
  );
  const bar = document.createElement("span");
  bar.className = "air-day-bar";
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", daySummary(day));
  for (const grade of AIR_GRADES) {
    if (day.hours[grade] === 0) continue;
    const part = document.createElement("span");
    part.dataset.grade = grade;
    // Of a whole day: hours without a score stay empty.
    part.style.width = `${(day.hours[grade] / 24) * 100}%`;
    bar.append(part);
  }
  const words = document.createElement("span");
  words.className = "air-day-words";
  words.textContent = hoursBelowGood(day) > 0 ? daySummary(day) : "";
  row.append(name, bar, words);
  return row;
}

function legend(days: readonly AirDay[]): HTMLElement {
  const element = document.createElement("div");
  element.className = "air-legend";
  for (const grade of AIR_GRADES) {
    if (!days.some((day) => day.hours[grade] > 0)) continue;
    const item = document.createElement("span");
    const swatch = document.createElement("span");
    swatch.className = "air-swatch";
    swatch.dataset.grade = grade;
    item.append(swatch, label(grade));
    element.append(item);
  }
  return element;
}

export function airSection(
  air: AirQuality,
  history: AirHistory | null,
): HTMLElement | null {
  if (!hasAir(air)) return null;
  const children: Node[] = [rows(airRows(air))];
  if (air.calibrating) {
    children.push(
      note("The sensor is calibrating: its values may be off for now."),
    );
  }
  const days = history
    ? airDays(history.points, history.bucketSeconds, localDayStart)
    : [];
  if (days.length > 0) {
    const list = document.createElement("div");
    list.className = "air-days";
    // Newest day first.
    list.append(...[...days].reverse().map(dayRow));
    children.push(list, legend(days));
  }
  children.push(
    note(
      "Graded like the Ruuvi app, from CO₂ and fine particles (PM2.5). Each bar is one day.",
    ),
  );
  return section("Air", ...children);
}
