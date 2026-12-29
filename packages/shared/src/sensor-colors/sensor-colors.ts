// The colours sensors are given, one each, for good. Chosen by measuring
// (OKLab distance, times 100) for thin lines on the dark theme's #121212:
// any two of the first 12 are at least 17 apart, and at least 8 apart with
// red-green colour blindness; any two of all 20 are at least 10 apart. Each
// has a contrast of at least 4.5 with the dark background.
//
// A sensor's colour is stored with it, so editing this list changes only
// what new sensors get. Hand out in order: the first ones differ the most.
export const SENSOR_COLORS: readonly string[] = [
  "#62c7fc", // sky blue
  "#fd2e1c", // red
  "#6cfe0c", // neon green
  "#f928c2", // magenta
  "#e1961b", // orange
  "#5f8938", // olive green
  "#ae6c87", // mauve
  "#f39ac8", // light pink
  "#f3e29c", // cream
  "#61cb7c", // soft green
  "#9769fc", // violet
  "#1d8ec0", // deep blue
  "#8de8f8", // ice blue
  "#5af7c4", // mint
  "#e571f1", // orchid
  "#c4d018", // mustard lime
  "#0cad98", // teal
  "#ec7385", // salmon
  "#609efa", // cornflower
  "#a09753", // khaki
];

// For a sensor whose colour is not known yet: a gray no sensor has, so a
// line never shows in another sensor's colour first.
export const UNKNOWN_SENSOR_COLOR = "#8a8a8a";

// The colour for a new sensor: the first one that no sensor has. With more
// sensors than colours, the first of those used least.
export function nextSensorColor(taken: Iterable<string>): string {
  const uses = new Map(SENSOR_COLORS.map((color) => [color, 0]));
  for (const color of taken) {
    const count = uses.get(color);
    if (count !== undefined) uses.set(color, count + 1);
  }
  const fewest = Math.min(...uses.values());
  return SENSOR_COLORS.find((color) => uses.get(color) === fewest)!;
}
