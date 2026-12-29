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

// Where each marker goes; those outside the chart's time are left out.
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
  return placed;
}

// The marker under a pointer, the nearest when several are within reach.
export function markerAt(
  placed: readonly PlacedMarker[],
  x: number,
  y: number,
  reach: number = MARKER_REACH,
): string | null {
  // On a marker's line counts as on the marker; then the nearest start.
  let nearest: { id: string; distance: number; fromStart: number } | null =
    null;
  for (const marker of placed) {
    if (Math.abs(y - marker.y) > reach) continue;
    const distance =
      x < marker.x ? marker.x - x : x > marker.xEnd ? x - marker.xEnd : 0;
    const fromStart = Math.abs(x - marker.x);
    if (distance > reach) continue;
    if (
      !nearest ||
      distance < nearest.distance ||
      (distance === nearest.distance && fromStart < nearest.fromStart)
    ) {
      nearest = { id: marker.id, distance, fromStart };
    }
  }
  return nearest?.id ?? null;
}

export function drawMarkers(
  ctx: CanvasRenderingContext2D,
  placed: readonly PlacedMarker[],
  background: string,
): void {
  ctx.save();
  ctx.setLineDash([]);
  for (const marker of placed) {
    ctx.strokeStyle = marker.color;
    ctx.fillStyle = marker.open ? marker.color : background;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 2;
    if (marker.xEnd > marker.x) {
      ctx.beginPath();
      ctx.moveTo(marker.x, marker.y);
      ctx.lineTo(marker.xEnd, marker.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.5;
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
