// The home's events on the chart: a small diamond at the top of the plot
// where each began, in its sensor's colour, with a line for as long as it
// lasted. Filled while it is open, hollow once someone has resolved it.

export interface EventMarker {
  id: string;
  sensorMac: string;
  start: number; // seconds
  end: number;
  open: boolean;
}

export interface PlacedMarker {
  id: string;
  x: number;
  xEnd: number;
  y: number;
  color: string;
  open: boolean;
}

export interface MarkerArea {
  left: number;
  right: number;
  y: number;
  x: (timestamp: number) => number;
  // Null for a sensor the chart does not draw.
  colorOf: (sensorMac: string) => string | null;
}

const SIZE = 5;
// A finger needs 44 points; the marker is the middle of them.
export const MARKER_REACH = 22;

// Where each marker goes; those outside the chart's time are left out. Open
// ones come last, so they are drawn on top of resolved ones on their spot.
export function placeMarkers(
  markers: readonly EventMarker[],
  area: MarkerArea,
): PlacedMarker[] {
  const placed: PlacedMarker[] = [];
  for (const marker of markers) {
    const color = area.colorOf(marker.sensorMac);
    const x = area.x(marker.start);
    const xEnd = area.x(marker.end);
    if (!color || xEnd < area.left || x > area.right) continue;
    placed.push({
      id: marker.id,
      x: Math.max(area.left, x),
      xEnd: Math.min(area.right, xEnd),
      y: area.y,
      color,
      open: marker.open,
    });
  }
  return placed.sort((a, b) => Number(a.open) - Number(b.open));
}

// The marker under a pointer, the nearest when several are within reach. Of
// those on one spot it is the one on top, so what a tap opens is what shows.
export function markerAt(
  placed: readonly PlacedMarker[],
  x: number,
  y: number,
  reach: number = MARKER_REACH,
): string | null {
  // On a marker's line counts as on the marker; then the nearest start.
  const near = placed
    .filter((marker) => Math.abs(y - marker.y) <= reach)
    .map((marker) => ({
      marker,
      distance: Math.max(marker.x - x, x - marker.xEnd, 0),
      fromStart: Math.abs(x - marker.x),
    }))
    .filter(({ distance }) => distance <= reach);
  const nearest = [...near].sort(
    (a, b) => a.distance - b.distance || a.fromStart - b.fromStart,
  )[0]?.marker;
  if (!nearest) return null;
  // An open marker covers a resolved one that its diamond reaches.
  const onSpot = near.filter(
    ({ marker }) =>
      marker.x === nearest.x ||
      (marker.open &&
        !nearest.open &&
        Math.abs(marker.x - nearest.x) < SIZE * 2),
  );
  return onSpot.at(-1)?.marker.id ?? null;
}

export function drawMarkers(
  ctx: CanvasRenderingContext2D,
  placed: readonly PlacedMarker[],
  background: string,
): void {
  ctx.save();
  ctx.setLineDash([]);
  // Every line first: one across a hollow diamond would seem to fill it.
  ctx.globalAlpha = 0.6;
  ctx.lineWidth = 2;
  for (const marker of placed) {
    if (marker.xEnd <= marker.x) continue;
    ctx.strokeStyle = marker.color;
    ctx.beginPath();
    ctx.moveTo(marker.x, marker.y);
    ctx.lineTo(marker.xEnd, marker.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1.5;
  for (const marker of placed) {
    ctx.strokeStyle = marker.color;
    ctx.fillStyle = marker.open ? marker.color : background;
    ctx.beginPath();
    ctx.moveTo(marker.x, marker.y - SIZE);
    ctx.lineTo(marker.x + SIZE, marker.y);
    ctx.lineTo(marker.x, marker.y + SIZE);
    ctx.lineTo(marker.x - SIZE, marker.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
