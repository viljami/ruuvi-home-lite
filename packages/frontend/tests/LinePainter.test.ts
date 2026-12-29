import { describe, expect, it } from "vitest";
import {
  drawLine,
  gapSeconds,
  splitAtGaps,
  type LineStyle,
} from "../src/components/chart/LinePainter.js";

// Records what is drawn: each stroke with its dash and points, each fill.
function recorder() {
  const strokes: { dash: number[]; alpha: number; points: number[][] }[] = [];
  const fills: { alpha: number; arc: boolean }[] = [];
  let path: number[][] = [];
  let arc = false;
  let dash: number[] = [];
  const ctx = {
    globalAlpha: 1,
    lineWidth: 1,
    beginPath: () => {
      path = [];
      arc = false;
    },
    moveTo: (x: number, y: number) => path.push([x, y]),
    lineTo: (x: number, y: number) => path.push([x, y]),
    closePath: () => {},
    arc: () => (arc = true),
    setLineDash: (value: number[]) => (dash = value),
    stroke: () => strokes.push({ dash, alpha: ctx.globalAlpha, points: path }),
    fill: () => fills.push({ alpha: ctx.globalAlpha, arc }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, strokes, fills };
}

const style: LineStyle = {
  color: "#f00",
  opacity: 1,
  width: 2,
  dash: [],
  band: 0.25,
  dots: 0,
};

describe("gaps", () => {
  it.each([
    [60, 600],
    [900, 1800],
    [86_400, 172_800],
  ])("a %i s bucket allows %i s between points", (bucket, gap) => {
    expect(gapSeconds(bucket)).toBe(gap);
  });

  it("splits points where readings are missing", () => {
    const at = (timestamp: number) => ({ timestamp });
    expect(
      splitAtGaps(
        [at(0), at(900), at(1800), at(9000), at(9900), at(20_000)],
        1800,
      ),
    ).toEqual([[at(0), at(900), at(1800)], [at(9000), at(9900)], [at(20_000)]]);
    expect(splitAtGaps([], 1800)).toEqual([]);
  });
});

describe("drawLine", () => {
  it("draws each run, and a faint dotted bridge over the gap between", () => {
    const { ctx, strokes } = recorder();
    drawLine(
      ctx,
      [
        [
          { x: 0, y: 10 },
          { x: 10, y: 12 },
        ],
        [
          { x: 50, y: 20 },
          { x: 60, y: 22 },
        ],
      ],
      style,
    );
    expect(strokes.map((s) => s.points)).toEqual([
      [
        [0, 10],
        [10, 12],
      ],
      [
        [10, 12],
        [50, 20],
      ],
      [
        [50, 20],
        [60, 22],
      ],
    ]);
    expect(strokes[1]!.dash).toEqual([1, 5]);
    expect(strokes[1]!.alpha).toBeLessThan(strokes[0]!.alpha);
    expect(strokes[2]!.dash).toEqual([]);
  });

  it("fills the band between minimum and maximum only where there is one", () => {
    const run = [
      { x: 0, y: 10, yMin: 12, yMax: 8 },
      { x: 10, y: 11, yMin: 13, yMax: 9 },
    ];
    const banded = recorder();
    drawLine(banded.ctx, [run], style);
    expect(banded.fills).toEqual([{ alpha: 0.25, arc: false }]);
    const off = recorder();
    drawLine(off.ctx, [run], { ...style, band: 0 });
    expect(off.fills).toEqual([]);
    const none = recorder();
    drawLine(
      none.ctx,
      [
        [
          { x: 0, y: 1 },
          { x: 1, y: 2 },
        ],
      ],
      style,
    );
    expect(none.fills).toEqual([]);
  });

  it.each([
    ["when asked to", { dots: 3 }, 2, 2],
    ["not otherwise", {}, 2, 0],
    ["for a lone point, which no line would show", {}, 1, 1],
  ])("draws dots %s", (_name, changes, points, dots) => {
    const { ctx, fills } = recorder();
    const run = Array.from({ length: points }, (_, i) => ({ x: i, y: i }));
    drawLine(ctx, [run], { ...style, ...changes });
    expect(fills.filter((fill) => fill.arc)).toHaveLength(dots);
  });
});
