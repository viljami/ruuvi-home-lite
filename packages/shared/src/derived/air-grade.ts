// Ruuvi's Indoor Air Quality Score and its grades, so the dashboard agrees
// with the Ruuvi app:
// https://docs.ruuvi.com/ruuvi-air-firmware/ruuvi-indoor-air-quality-score-iaqs
// Pure functions.

export type AirGrade = "excellent" | "good" | "fair" | "poor" | "very-poor";

// Best first.
export const AIR_GRADES: readonly AirGrade[] = [
  "excellent",
  "good",
  "fair",
  "poor",
  "very-poor",
];

export const AIR_GRADE_LABELS: Readonly<Record<AirGrade, string>> = {
  excellent: "Excellent",
  good: "Good",
  fair: "Fair",
  poor: "Poor",
  "very-poor": "Very poor",
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

const CO2_MIN = 420;
const CO2_MAX = 2300;
const PM25_MAX = 60;

// 0 (worst) to 100 (best), from CO2 (ppm) and PM2.5 (µg/m³). Null unless
// both are numbers.
export function airQualityScore(
  co2: number | null | undefined,
  pm25: number | null | undefined,
): number | null {
  if (
    typeof co2 !== "number" ||
    typeof pm25 !== "number" ||
    !Number.isFinite(co2) ||
    !Number.isFinite(pm25)
  ) {
    return null;
  }
  const dx = clamp(pm25, 0, PM25_MAX) * (100 / PM25_MAX);
  const dy =
    (clamp(co2, CO2_MIN, CO2_MAX) - CO2_MIN) * (100 / (CO2_MAX - CO2_MIN));
  const score = clamp(100 - Math.hypot(dx, dy), 0, 100);
  return Math.round(score * 100) / 100;
}

// Lower bounds of each grade's score, best first. The grade uses the score
// rounded to a whole number, as Ruuvi's does.
const SCORE_FLOORS: readonly [AirGrade, number][] = [
  ["excellent", 90],
  ["good", 80],
  ["fair", 50],
  ["poor", 10],
  ["very-poor", 0],
];

export function gradeOfScore(score: number): AirGrade {
  const rounded = Math.round(score);
  return SCORE_FLOORS.find(([, floor]) => rounded >= floor)![0];
}

// Upper limits of each grade for one measurement, best first; the last
// grade has none.
export interface GradeBand {
  grade: AirGrade;
  from: number;
  to: number; // Infinity for the worst grade
}

function bands(start: number, limits: number[]): GradeBand[] {
  return AIR_GRADES.map((grade, i) => ({
    grade,
    from: i === 0 ? start : limits[i - 1]!,
    to: limits[i] ?? Infinity,
  }));
}

export const CO2_BANDS: readonly GradeBand[] = bands(0, [600, 800, 1400, 2100]);
export const PM25_BANDS: readonly GradeBand[] = bands(0, [6, 12, 30, 55]);
// Bands of the score itself, on its own 0 to 100 axis (higher is better).
export const SCORE_BANDS: readonly GradeBand[] = [
  { grade: "excellent", from: 89.5, to: 100 },
  { grade: "good", from: 79.5, to: 89.5 },
  { grade: "fair", from: 49.5, to: 79.5 },
  { grade: "poor", from: 9.5, to: 49.5 },
  { grade: "very-poor", from: 0, to: 9.5 },
];

// A value on a limit belongs to the better grade ("up to 600").
export function gradeOf(
  bandList: readonly GradeBand[],
  value: number,
): AirGrade {
  return (bandList.find((band) => value <= band.to) ?? bandList.at(-1)!).grade;
}

export const gradeOfCo2 = (ppm: number): AirGrade => gradeOf(CO2_BANDS, ppm);
export const gradeOfPm25 = (value: number): AirGrade =>
  gradeOf(PM25_BANDS, value);

// The worse of two grades; null counts as no opinion.
export function worseGrade(
  a: AirGrade | null,
  b: AirGrade | null,
): AirGrade | null {
  if (a === null || b === null) return a ?? b;
  return AIR_GRADES.indexOf(a) >= AIR_GRADES.indexOf(b) ? a : b;
}
