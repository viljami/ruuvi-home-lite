// Draws one sensor's line of one measurement: an optional band between
// the minimum and maximum, the line, and optional dots. Where readings are
// missing the line stops, and a faint dotted stroke bridges the gap, so a
// silent sensor never looks like a steady one.

export interface LinePoint {
  x: number;
  y: number;
  // The band's edges, when the point has a minimum and a maximum.
  yMin?: number;
  yMax?: number;
}

export interface LineStyle {
  color: string;
  opacity: number;
  width: number;
  dash: number[];
  // Opacity of the band relative to the line's; 0 draws none.
  band: number;
  // Radius of a dot at every point; 0 draws none. A lone point always
  // gets one, or it would not show at all.
  dots: number;
  dotOpacity?: number;
}

// How far apart two buckets may be before the stretch between them counts
// as missing: two buckets, and at least ten minutes so that the hour view
// does not break at every late reading.
export function gapSeconds(bucketSeconds: number): number {
  return Math.max(2 * bucketSeconds, 600);
}

// Runs of points with no gap between them, in order.
export function splitAtGaps<T extends { timestamp: number }>(
  points: readonly T[],
  maxGapSeconds: number,
): T[][] {
  const runs: T[][] = [];
  for (const point of points) {
    const run = runs.at(-1);
    const previous = run?.at(-1);
    if (
      run &&
      previous &&
      point.timestamp - previous.timestamp <= maxGapSeconds
    ) {
      run.push(point);
    } else {
      runs.push([point]);
    }
  }
  return runs;
}

const GAP_DASH = [1, 5];
const GAP_OPACITY = 0.45;

function tracePath(
  ctx: CanvasRenderingContext2D,
  points: readonly { x: number; y: number }[],
): void {
  points.forEach((point, index) =>
    index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y),
  );
}

function drawBand(
  ctx: CanvasRenderingContext2D,
  run: readonly LinePoint[],
  style: LineStyle,
): void {
  if (style.band <= 0 || !run.some((p) => p.yMin !== undefined)) return;
  ctx.beginPath();
  tracePath(
    ctx,
    run.map((p) => ({ x: p.x, y: p.yMax ?? p.y })),
  );
  for (let i = run.length - 1; i >= 0; i--) {
    ctx.lineTo(run[i]!.x, run[i]!.yMin ?? run[i]!.y);
  }
  ctx.closePath();
  ctx.fillStyle = style.color;
  ctx.globalAlpha = style.opacity * style.band;
  ctx.fill();
}

export function drawLine(
  ctx: CanvasRenderingContext2D,
  runs: readonly (readonly LinePoint[])[],
  style: LineStyle,
): void {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = style.color;
  runs.forEach((run, index) => {
    drawBand(ctx, run, style);
    ctx.globalAlpha = style.opacity;
    ctx.lineWidth = style.width;
    ctx.setLineDash(style.dash);
    ctx.beginPath();
    tracePath(ctx, run);
    ctx.stroke();

    const next = runs[index + 1];
    if (next) {
      ctx.globalAlpha = style.opacity * GAP_OPACITY;
      ctx.lineWidth = 1;
      ctx.setLineDash(GAP_DASH);
      ctx.beginPath();
      tracePath(ctx, [run.at(-1)!, next[0]!]);
      ctx.stroke();
    }
  });

  ctx.setLineDash([]);
  const total = runs.reduce((sum, run) => sum + run.length, 0);
  const radius = style.dots > 0 ? style.dots : total === 1 ? 4 : 0;
  if (radius > 0) {
    ctx.fillStyle = style.color;
    ctx.globalAlpha = style.opacity * (style.dotOpacity ?? 1);
    for (const point of runs.flat()) {
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}
