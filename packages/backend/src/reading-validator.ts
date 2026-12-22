import type { ExtendedSensorReading } from "@ruuvi-home/shared";

// Rejects readings that a RuuviTag cannot produce, or that arrive with a
// clock far from ours. Used before anything is stored or broadcast.

const MAC_PATTERN = /^[a-fA-F0-9:-]{12,17}$/;
const MAX_AHEAD_SECONDS = 60 * 60;
// A gateway reading may arrive this late and still be stored at the time it
// was measured.
export const MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

export type InvalidReason =
  | "mac"
  | "temperature"
  | "timestamp"
  | "clock-skew"
  | "humidity"
  | "pressure";

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && !Number.isNaN(value);

export function findInvalidField(
  reading: ExtendedSensorReading,
  nowSeconds: number,
  maxAgeSeconds: number = MAX_AGE_SECONDS,
): InvalidReason | null {
  if (
    typeof reading.sensorMac !== "string" ||
    !MAC_PATTERN.test(reading.sensorMac)
  ) {
    return "mac";
  }
  if (
    !isNumber(reading.temperature) ||
    reading.temperature < -40 ||
    reading.temperature > 85
  ) {
    return "temperature";
  }
  if (!isNumber(reading.timestamp) || reading.timestamp <= 0) {
    return "timestamp";
  }
  const age = nowSeconds - reading.timestamp;
  if (age > maxAgeSeconds || age < -MAX_AHEAD_SECONDS) {
    return "clock-skew";
  }
  if (
    reading.humidity !== null &&
    (!isNumber(reading.humidity) ||
      reading.humidity < 0 ||
      reading.humidity > 100)
  ) {
    return "humidity";
  }
  if (
    reading.pressure !== null &&
    (!isNumber(reading.pressure) ||
      reading.pressure < 300 ||
      reading.pressure > 1100)
  ) {
    return "pressure";
  }
  return null;
}
