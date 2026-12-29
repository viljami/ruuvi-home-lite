import {
  CO2_BANDS,
  PM25_BANDS,
  SCORE_BANDS,
  type AirGrade,
  type GradeBand,
} from "@ruuvi-home/shared";
import type { AirLaneKey } from "./ChartMetrics.js";

// The scale of one lane of the Air strip. CO2, PM2.5 and the air quality
// score have Ruuvi's grades, so their lanes keep a fixed scale (the same
// picture always means the same air) and tint the stretches that are worse
// than good. VOC and NOx are indexes against the sensor's own usual air:
// their lanes mark that usual level. Other lanes fit their values.

export interface LaneScale {
  min: number;
  max: number;
  // Grades worse than good that the scale reaches, each as a stretch of it.
  tints: { grade: AirGrade; from: number; to: number }[];
  // The sensor's usual level, for an index.
  usual?: number;
}

interface Graded {
  min: number;
  // The scale reaches at least this far, further when the values do.
  reach: number;
  // The scale never goes beyond this.
  limit?: number;
  bands: readonly GradeBand[];
}

const GRADED: Partial<Record<AirLaneKey, Graded>> = {
  // Outdoor air is about 420 ppm; fair begins at 800.
  co2: { min: 400, reach: 1000, bands: CO2_BANDS },
  pm25: { min: 0, reach: 15, bands: PM25_BANDS },
  airScore: { min: 0, reach: 100, limit: 100, bands: SCORE_BANDS },
};

// Sensirion's indexes: 100 is the usual VOC level, 1 the usual NOx level.
const USUAL: Partial<Record<AirLaneKey, { usual: number; reach: number }>> = {
  vocIndex: { usual: 100, reach: 200 },
  noxIndex: { usual: 1, reach: 10 },
};

const QUIET_GRADES: readonly AirGrade[] = ["excellent", "good"];

export function laneScale(
  key: AirLaneKey,
  values: readonly number[],
): LaneScale | null {
  if (values.length === 0) return null;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const graded = GRADED[key];
  if (graded) {
    const max = Math.min(
      Math.max(graded.reach, high * 1.05),
      graded.limit ?? Infinity,
    );
    const min = Math.min(graded.min, low);
    const tints = graded.bands
      .filter((band) => !QUIET_GRADES.includes(band.grade))
      .map((band) => ({
        grade: band.grade,
        from: Math.max(band.from, min),
        to: Math.min(band.to, max),
      }))
      .filter((band) => band.to > band.from);
    return { min, max, tints };
  }
  const index = USUAL[key];
  if (index) {
    return {
      min: 0,
      max: Math.max(index.reach, high * 1.05),
      tints: [],
      usual: index.usual,
    };
  }
  const pad = low === high ? Math.abs(low) * 0.1 || 1 : (high - low) * 0.1;
  return { min: Math.max(0, low - pad), max: high + pad, tints: [] };
}

// Tints faint enough to sit behind the lines. The same three colours mark
// the grades everywhere.
export const GRADE_COLORS: Readonly<Record<AirGrade, string>> = {
  excellent: "#2e9e5b",
  good: "#7cb342",
  fair: "#e6a700",
  poor: "#e8710a",
  "very-poor": "#d93025",
};

export const GRADE_TINT_ALPHA: Readonly<Record<AirGrade, number>> = {
  excellent: 0,
  good: 0,
  fair: 0.12,
  poor: 0.16,
  "very-poor": 0.2,
};
