import { dewPoint, humidityAt } from "../derived/climate.js";

// What the readings say about heating and airing, worked out from a room's
// temperature and humidity beside the outdoor sensor's. Pure functions; no
// heating power is measured, so everything here is a comparison between
// rooms and days, not an energy bill.

export interface ClimatePoint {
  timestamp: number; // seconds, the start of its bucket
  temperature: number;
  humidity: number | null;
}

export interface RoomHeat {
  sensorMac: string;
  average: number; // °C over the last week
  // How many degrees the room moves when it gets a degree warmer outside:
  // near 0 for a room the heating holds steady, near 1 for an unheated one.
  // Null until there are enough days with different weather.
  follows: number | null;
  // °C an hour the room lost, for a 20 °C difference to outdoors, the
  // times it cooled for hours. Null until it has been seen cooling.
  coolsPerHour: number | null;
  coolingStretches: number;
  // Hours of the last week at 70 % relative humidity or more.
  dampHours: number;
  // Hours of the last week when a cold corner of the room (an outer
  // corner, a window frame) would have been at 80 % or more: where mould
  // starts.
  coldCornerHours: number;
}

export interface Ventilation {
  sensorMac: string;
  // Air changes an hour, from how fast CO2 fell. Null when it never fell
  // for long enough.
  airChanges: number | null;
  stretches: number;
}

export interface HeatingReport {
  generatedAt: number;
  outdoorMac: string;
  outdoorNow: number | null;
  // Heating degree days (base 17 °C) of the last 7 and 30 days, and how
  // many days of readings the 30 are made of.
  degreeDays: { week: number; month: number; days: number };
  rooms: RoomHeat[];
  ventilation: Ventilation[];
}

export const DEGREE_DAY_BASE = 17;
export const DAMP_HUMIDITY = 70;
export const MOULD_HUMIDITY = 80;
// How warm a cold corner is between outdoors (0) and the room (1): the
// temperature factor a sound older building just reaches.
export const COLD_CORNER_FACTOR = 0.7;
export const OUTDOOR_CO2 = 420;
// Sensors with these tags are not rooms to heat.
export const NOT_A_ROOM = ["outdoor", "sauna", "fridge", "freezer", "heating"];

const DAY = 86_400;
const HOUR = 3600;
const round = (value: number, digits: number): number =>
  Math.round(value * 10 ** digits) / 10 ** digits;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

// Mean temperature of each day (UTC) that has readings.
export function dailyMeans(
  points: readonly ClimatePoint[],
): Map<number, number> {
  const sums = new Map<number, { sum: number; count: number }>();
  for (const point of points) {
    const day = Math.floor(point.timestamp / DAY);
    const entry = sums.get(day) ?? { sum: 0, count: 0 };
    entry.sum += point.temperature;
    entry.count += 1;
    sums.set(day, entry);
  }
  return new Map([...sums].map(([day, { sum, count }]) => [day, sum / count]));
}

export const MIN_WEATHER_DAYS = 5;
export const MIN_WEATHER_SPREAD = 3;

// The slope of the room's daily mean against the outdoor daily mean.
export function followsWeather(
  indoor: ReadonlyMap<number, number>,
  outdoor: ReadonlyMap<number, number>,
): number | null {
  const pairs = [...indoor].flatMap(([day, inside]) => {
    const outside = outdoor.get(day);
    return outside === undefined ? [] : [[outside, inside] as const];
  });
  if (pairs.length < MIN_WEATHER_DAYS) return null;
  const xs = pairs.map(([x]) => x);
  if (Math.max(...xs) - Math.min(...xs) < MIN_WEATHER_SPREAD) return null;
  const meanX = xs.reduce((a, b) => a + b, 0) / pairs.length;
  const meanY = pairs.reduce((a, [, y]) => a + y, 0) / pairs.length;
  let over = 0;
  let under = 0;
  for (const [x, y] of pairs) {
    over += (x - meanX) * (y - meanY);
    under += (x - meanX) ** 2;
  }
  return round(over / under, 2);
}

// Heating degree days: how much colder than the base each day was.
export function degreeDays(
  outdoor: ReadonlyMap<number, number>,
  fromDay: number,
  base: number = DEGREE_DAY_BASE,
): number {
  let total = 0;
  for (const [day, mean] of outdoor) {
    if (day >= fromDay) total += Math.max(0, base - mean);
  }
  return Math.round(total);
}

const MIN_COOLING_HOURS = 3;
// A room the heating holds drifts by tenths of a degree; a whole degree
// lost in one go means the heating paused or was turned down.
const MIN_COOLING_DROP = 1;
const MIN_COOLING_DIFFERENCE = 5;
const REFERENCE_DIFFERENCE = 20;

// How fast the room cools when the heating pauses. Looks for stretches of
// hours in which it only cooled and lost a degree or more (a night
// setback, a day away, a fire gone out), and fits Newton's cooling to each:
// the drop depends on how much colder it is outside. Hourly points.
export function coolingRate(
  indoor: readonly ClimatePoint[],
  outdoor: readonly ClimatePoint[],
): { coolsPerHour: number | null; stretches: number } {
  const outside = new Map(outdoor.map((p) => [p.timestamp, p.temperature]));
  const rates: number[] = [];
  let start = 0;
  const close = (end: number): void => {
    const first = indoor[start]!;
    const last = indoor[end]!;
    const hours = (last.timestamp - first.timestamp) / HOUR;
    const between = indoor
      .slice(start, end + 1)
      .flatMap((p) => outside.get(p.timestamp) ?? []);
    if (
      hours < MIN_COOLING_HOURS ||
      first.temperature - last.temperature < MIN_COOLING_DROP ||
      between.length === 0
    ) {
      return;
    }
    const cold = between.reduce((a, b) => a + b, 0) / between.length;
    if (last.temperature - cold < MIN_COOLING_DIFFERENCE) return;
    const rate =
      Math.log((first.temperature - cold) / (last.temperature - cold)) / hours;
    rates.push(rate * REFERENCE_DIFFERENCE);
  };
  for (let i = 1; i <= indoor.length; i++) {
    const cooling =
      i < indoor.length &&
      indoor[i]!.timestamp - indoor[i - 1]!.timestamp === HOUR &&
      indoor[i]!.temperature < indoor[i - 1]!.temperature;
    if (cooling) continue;
    close(i - 1);
    start = i;
  }
  const middle = median(rates);
  return {
    coolsPerHour: middle === null ? null : round(middle, 2),
    stretches: rates.length,
  };
}

// Relative humidity at a cold corner of the room. Null without humidity.
export function coldCornerHumidity(
  temperature: number,
  humidity: number | null,
  outdoor: number,
  factor: number = COLD_CORNER_FACTOR,
): number | null {
  if (humidity === null) return null;
  const dew = dewPoint(temperature, humidity);
  if (dew === null) return null;
  // A corner is never warmer than the room, also when it is hot outside.
  const surface = Math.min(
    temperature,
    outdoor + factor * (temperature - outdoor),
  );
  return humidityAt(dew, surface);
}

// Hours at or over the damp limit, and hours a cold corner was at or over
// the mould limit. Hourly points.
export function dampHours(
  indoor: readonly ClimatePoint[],
  outdoor: readonly ClimatePoint[],
): { dampHours: number; coldCornerHours: number } {
  const outside = new Map(outdoor.map((p) => [p.timestamp, p.temperature]));
  let damp = 0;
  let corner = 0;
  for (const point of indoor) {
    if (point.humidity !== null && point.humidity >= DAMP_HUMIDITY) damp += 1;
    const cold = outside.get(point.timestamp);
    if (cold === undefined) continue;
    const there = coldCornerHumidity(point.temperature, point.humidity, cold);
    if (there !== null && there >= MOULD_HUMIDITY) corner += 1;
  }
  return { dampHours: damp, coldCornerHours: corner };
}

const MIN_DECAY_START = 700;
const MIN_DECAY_END = OUTDOOR_CO2 + 50;
const MIN_DECAY_SECONDS = 2700;

// Air changes an hour from stretches in which CO2 only fell (the room
// emptied, a window opened): the faster it nears outdoor air, the more air
// is changed. Points a quarter of an hour apart or so.
export function airChangeRate(
  co2: readonly { timestamp: number; value: number }[],
): { airChanges: number | null; stretches: number } {
  const rates: number[] = [];
  let start = 0;
  const close = (end: number): void => {
    const first = co2[start]!;
    // Near outdoor air the fall flattens into noise: stop above it.
    let last = co2[end]!;
    for (let i = end; i > start && last.value < MIN_DECAY_END; i--) {
      last = co2[i - 1]!;
    }
    const seconds = last.timestamp - first.timestamp;
    if (first.value < MIN_DECAY_START || seconds < MIN_DECAY_SECONDS) return;
    rates.push(
      Math.log((first.value - OUTDOOR_CO2) / (last.value - OUTDOOR_CO2)) /
        (seconds / HOUR),
    );
  };
  for (let i = 1; i <= co2.length; i++) {
    const falling =
      i < co2.length &&
      co2[i]!.timestamp - co2[i - 1]!.timestamp <= 1800 &&
      co2[i]!.value < co2[i - 1]!.value;
    if (falling) continue;
    close(i - 1);
    start = i;
  }
  const middle = median(rates);
  return {
    airChanges: middle === null ? null : round(middle, 1),
    stretches: rates.length,
  };
}

export interface HeatingInput {
  now: number;
  outdoorMac: string;
  // Which sensors are no rooms: by their tags.
  tags: ReadonlyMap<string, readonly string[]>;
  // Per sensor: six-hour points of a month, hourly points of a week.
  month: ReadonlyMap<string, readonly ClimatePoint[]>;
  week: ReadonlyMap<string, readonly ClimatePoint[]>;
  // Per Ruuvi Air: CO2 of the last day.
  co2: ReadonlyMap<string, readonly { timestamp: number; value: number }[]>;
}

export function heatingReport(input: HeatingInput): HeatingReport {
  const { now, outdoorMac } = input;
  const outdoorWeek = input.week.get(outdoorMac) ?? [];
  const outdoorDaily = dailyMeans(input.month.get(outdoorMac) ?? []);
  const today = Math.floor(now / DAY);
  const isRoom = (mac: string): boolean =>
    mac !== outdoorMac &&
    !(input.tags.get(mac) ?? []).some((tag) => NOT_A_ROOM.includes(tag));

  const rooms: RoomHeat[] = [...input.week]
    .filter(([mac, points]) => isRoom(mac) && points.length > 0)
    .map(([sensorMac, points]) => ({
      sensorMac,
      average: round(
        points.reduce((sum, p) => sum + p.temperature, 0) / points.length,
        1,
      ),
      follows: followsWeather(
        dailyMeans(input.month.get(sensorMac) ?? []),
        outdoorDaily,
      ),
      ...(({ coolsPerHour, stretches }) => ({
        coolsPerHour,
        coolingStretches: stretches,
      }))(coolingRate(points, outdoorWeek)),
      ...dampHours(points, outdoorWeek),
    }))
    .sort((a, b) => a.sensorMac.localeCompare(b.sensorMac));

  return {
    generatedAt: now,
    outdoorMac,
    outdoorNow: outdoorWeek.at(-1)?.temperature ?? null,
    degreeDays: {
      week: degreeDays(outdoorDaily, today - 6),
      month: degreeDays(outdoorDaily, today - 29),
      days: [...outdoorDaily.keys()].filter((day) => day >= today - 29).length,
    },
    rooms,
    ventilation: [...input.co2]
      .filter(([mac]) => isRoom(mac))
      .map(([sensorMac, points]) => ({ sensorMac, ...airChangeRate(points) }))
      .sort((a, b) => a.sensorMac.localeCompare(b.sensorMac)),
  };
}
