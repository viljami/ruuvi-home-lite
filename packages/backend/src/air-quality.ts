import { AIR_QUALITY_NUMBERS, type AirQuality } from "@ruuvi-home/shared";

// The air quality values a reading has: finite numbers and the flag only,
// nothing for a RuuviTag. For the live updates sent to the dashboard.
export function pickAirQuality(reading: AirQuality): AirQuality {
  const air: AirQuality = {};
  for (const field of AIR_QUALITY_NUMBERS) {
    const value = reading[field];
    if (typeof value === "number" && Number.isFinite(value)) {
      air[field] = value;
    }
  }
  if (typeof reading.calibrating === "boolean") {
    air.calibrating = reading.calibrating;
  }
  return air;
}
