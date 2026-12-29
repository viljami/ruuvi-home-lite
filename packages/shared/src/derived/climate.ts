// Values worked out from temperature and relative humidity. Pure functions.

const A = 17.62;
const B = 243.12; // °C, Magnus coefficients over water (WMO)

const round2 = (value: number): number => Math.round(value * 100) / 100;

const usable = (temperature: number, humidity: number): boolean =>
  Number.isFinite(temperature) &&
  Number.isFinite(humidity) &&
  humidity > 0 &&
  humidity <= 100 &&
  temperature > -B;

// Saturation vapour pressure in hPa at `temperature` °C.
export function saturationPressure(temperature: number): number {
  return 6.112 * Math.exp((A * temperature) / (B + temperature));
}

// The temperature (°C) at which this air would start to condense. Null
// without a usable humidity.
export function dewPoint(temperature: number, humidity: number): number | null {
  if (!usable(temperature, humidity)) return null;
  const gamma =
    Math.log(humidity / 100) + (A * temperature) / (B + temperature);
  return round2((B * gamma) / (A - gamma));
}

// Water in the air, g/m³. Comparable between rooms at different
// temperatures, which relative humidity is not.
export function absoluteHumidity(
  temperature: number,
  humidity: number,
): number | null {
  if (!usable(temperature, humidity)) return null;
  const vapour = (humidity / 100) * saturationPressure(temperature);
  return round2((216.7 * vapour) / (273.15 + temperature));
}

// Relative humidity (%) the same air has at another temperature, such as at
// a cold wall. Above 100 means condensation.
export function humidityAt(
  dewPointC: number,
  surfaceTemperature: number,
): number {
  return round2(
    (saturationPressure(dewPointC) / saturationPressure(surfaceTemperature)) *
      100,
  );
}
