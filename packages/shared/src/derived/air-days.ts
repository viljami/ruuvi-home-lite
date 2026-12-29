import { AIR_GRADES, gradeOfScore, type AirGrade } from "./air-grade.js";

// How long the air was in each grade, day by day, from a sensor's hourly
// air quality scores. Pure: the caller says where a day starts, so the days
// are those of whoever is looking.

// One bucket: when it starts and its average score, 0 to 100.
export interface AirPoint {
  timestamp: number; // seconds
  score: number;
}

export type GradeHours = Record<AirGrade, number>;

export interface AirDay {
  dayStart: number; // seconds
  hours: GradeHours; // hours in each grade
  measured: number; // hours with a score at all
  worst: AirGrade;
}

const noHours = (): GradeHours => ({
  excellent: 0,
  good: 0,
  fair: 0,
  poor: 0,
  "very-poor": 0,
});

// Oldest day first. Days without a score are left out.
export function airDays(
  points: readonly AirPoint[],
  bucketSeconds: number,
  dayStartOf: (timestamp: number) => number,
): AirDay[] {
  const days = new Map<number, AirDay>();
  const hours = bucketSeconds / 3600;
  for (const { timestamp, score } of points) {
    if (!Number.isFinite(score)) continue;
    const dayStart = dayStartOf(timestamp);
    const day = days.get(dayStart) ?? {
      dayStart,
      hours: noHours(),
      measured: 0,
      worst: "excellent" as AirGrade,
    };
    const grade = gradeOfScore(score);
    day.hours[grade] += hours;
    day.measured += hours;
    if (AIR_GRADES.indexOf(grade) > AIR_GRADES.indexOf(day.worst)) {
      day.worst = grade;
    }
    days.set(dayStart, day);
  }
  return [...days.values()].sort((a, b) => a.dayStart - b.dayStart);
}

// Hours in grades worse than good: the part of a day worth a look.
export const hoursBelowGood = (day: AirDay): number =>
  day.hours.fair + day.hours.poor + day.hours["very-poor"];
