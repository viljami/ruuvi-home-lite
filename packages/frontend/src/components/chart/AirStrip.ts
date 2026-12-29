import type { ChartDataPoint } from "./ChartSeries.js";
import type { AirMetricInfo, MarkerShape } from "./ChartMetrics.js";
import { drawLine, splitAtGaps } from "./LinePainter.js";

// The Ruuvi Air values, drawn under the temperature and humidity lines on
// the same time axis: one lane per Air metric, each with its own scale, a
// thin line per sensor and a small marker at each value while they are far
// enough apart to see.

export const AIR_LANE_HEIGHT = 44;
// Space between the temperature plot and the strip.
export const AIR_STRIP_GAP = 10;
const MARKER_SIZE = 2.5;
const MIN_MARKER_SPACING = 10;

// The strip's height: every lane at its own height, but at most half of
// the plot while temperature or humidity is drawn above it, and all of it
// when neither is.
export function airStripHeight(
  lanes: number,
  plotHeight: number,
  mainShown: boolean,
): number {
  if (lanes === 0 || plotHeight <= 0) return 0;
  if (!mainShown) return plotHeight;
  return Math.min(lanes * AIR_LANE_HEIGHT, plotHeight / 2);
}

// A lane's scale: the values' range with a little room, never empty, and
// never below zero (no Air value is negative).
export function laneBounds(
  values: readonly number[],
): { min: number; max: number } | null {
  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = min === max ? Math.abs(min) * 0.1 || 1 : (max - min) * 0.1;
  return { min: Math.max(0, min - pad), max: max + pad };
}

export interface AirStripSeries {
  points: readonly ChartDataPoint[];
  color: string;
  opacity: number;
  emphasized: boolean;
}

export interface AirStripArea {
  left: number;
  right: number;
  top: number;
  bottom: number;
  x: (timestamp: number) => number;
  // Points further apart than this have missing readings between them.
  maxGapSeconds?: number;
}

export function drawAirStrip(
  ctx: CanvasRenderingContext2D,
  area: AirStripArea,
  lanes: readonly AirMetricInfo[],
  series: readonly AirStripSeries[],
  colors: { label: string; grid: string },
): void {
  if (lanes.length === 0 || area.bottom <= area.top) return;
  const laneHeight = (area.bottom - area.top) / lanes.length;
  lanes.forEach((lane, index) => {
    const top = area.top + index * laneHeight;
    const values = series.flatMap(({ points }) =>
      points.flatMap((p) => {
        const value = p.air?.[lane.key];
        return value === undefined ? [] : [value];
      }),
    );
    const bounds = laneBounds(values);
    drawLaneFrame(ctx, area, top, laneHeight, lane, bounds, colors);
    if (!bounds) return;
    const inner = { top: top + 6, bottom: top + laneHeight - 6 };
    const y = (value: number) =>
      inner.bottom -
      ((value - bounds.min) / (bounds.max - bounds.min)) *
        (inner.bottom - inner.top);
    series.forEach((s) => drawLaneLine(ctx, area, lane, s, y));
  });
  ctx.globalAlpha = 1;
}

function drawLaneFrame(
  ctx: CanvasRenderingContext2D,
  area: AirStripArea,
  top: number,
  height: number,
  lane: AirMetricInfo,
  bounds: { min: number; max: number } | null,
  colors: { label: string; grid: string },
): void {
  ctx.globalAlpha = 1;
  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 2]);
  ctx.beginPath();
  ctx.moveTo(area.left, top);
  ctx.lineTo(area.right, top);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = colors.label;
  ctx.font = "11px monospace";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillText(lane.label, area.left - 8, top + height / 2);
  if (!bounds) return;
  // The lane's range on the right, where humidity has its scale above.
  ctx.font = "10px monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(format(bounds.max, lane), area.right + 8, top + 2);
  ctx.textBaseline = "bottom";
  ctx.fillText(format(bounds.min, lane), area.right + 8, top + height - 2);
}

function drawLaneLine(
  ctx: CanvasRenderingContext2D,
  area: AirStripArea,
  lane: AirMetricInfo,
  series: AirStripSeries,
  y: (value: number) => number,
): void {
  const runs = splitAtGaps(
    series.points.filter((p) => p.air?.[lane.key] !== undefined),
    area.maxGapSeconds ?? Infinity,
  ).map((run) =>
    run.map((p) => ({ x: area.x(p.timestamp), y: y(p.air![lane.key]!) })),
  );
  const points = runs.flat();
  if (points.length === 0) return;
  drawLine(ctx, runs, {
    color: series.color,
    opacity: series.opacity,
    width: series.emphasized ? 2.5 : 1.5,
    dash: [],
    band: 0,
    dots: 0,
  });
  ctx.globalAlpha = series.opacity;
  ctx.fillStyle = series.color;
  const spacing = (area.right - area.left) / points.length;
  if (points.length === 1 || spacing >= MIN_MARKER_SPACING) {
    points.forEach((p) => drawMarker(ctx, lane.marker, p.x, p.y));
  }
}

export function drawMarker(
  ctx: CanvasRenderingContext2D,
  shape: MarkerShape,
  x: number,
  y: number,
  size: number = MARKER_SIZE,
): void {
  ctx.beginPath();
  if (shape === "circle") {
    ctx.arc(x, y, size, 0, Math.PI * 2);
  } else if (shape === "square") {
    ctx.rect(x - size, y - size, size * 2, size * 2);
  } else if (shape === "triangle") {
    ctx.moveTo(x, y - size * 1.2);
    ctx.lineTo(x + size * 1.2, y + size);
    ctx.lineTo(x - size * 1.2, y + size);
    ctx.closePath();
  } else {
    ctx.moveTo(x, y - size * 1.3);
    ctx.lineTo(x + size * 1.3, y);
    ctx.lineTo(x, y + size * 1.3);
    ctx.lineTo(x - size * 1.3, y);
    ctx.closePath();
  }
  ctx.fill();
}

function format(value: number, lane: AirMetricInfo): string {
  return value.toFixed(lane.decimals);
}
