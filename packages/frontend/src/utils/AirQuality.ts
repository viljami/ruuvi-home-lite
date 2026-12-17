import type { AirQuality } from "../types/index.js";

// The short air quality line of a Ruuvi Air's sensor card: CO2 and PM2.5,
// the two values that move most with ventilation, with every value in the
// tooltip. CO2 is graded like common indoor guidance: below 1000 ppm good,
// below 1500 ppm elevated, from 1500 ppm high.

export type Co2Level = "good" | "elevated" | "high";

export interface AirSummary {
  text: string;
  title: string;
  co2Level: Co2Level | null;
}

export function co2Level(ppm: number): Co2Level {
  if (ppm < 1000) return "good";
  if (ppm < 1500) return "elevated";
  return "high";
}

const has = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

const format = (value: number, decimals = 0) => value.toFixed(decimals);

// Null for a RuuviTag, or an Air that sent none of the values.
export function airSummary(air: AirQuality): AirSummary | null {
  const parts: string[] = [];
  const details: string[] = [];
  if (has(air.co2)) {
    parts.push(`CO₂ ${format(air.co2)}`);
    details.push(`CO₂ ${format(air.co2)} ppm`);
  }
  if (has(air.pm25)) {
    parts.push(`PM2.5 ${format(air.pm25, 1)}`);
  }
  for (const [label, value] of [
    ["PM1.0", air.pm1],
    ["PM2.5", air.pm25],
    ["PM4.0", air.pm4],
    ["PM10", air.pm10],
  ] as const) {
    if (has(value)) details.push(`${label} ${format(value, 1)} µg/m³`);
  }
  if (has(air.vocIndex)) details.push(`VOC index ${format(air.vocIndex)}`);
  if (has(air.noxIndex)) details.push(`NOx index ${format(air.noxIndex)}`);
  if (has(air.luminosity)) details.push(`Light ${format(air.luminosity)} lx`);
  if (details.length === 0) {
    return null;
  }
  if (air.calibrating) {
    parts.push("calibrating");
    details.push("Sensors calibrating: values may be off");
  }
  return {
    text: parts.join(" · ") || details[0]!,
    title: details.join("\n"),
    co2Level: has(air.co2) ? co2Level(air.co2) : null,
  };
}
