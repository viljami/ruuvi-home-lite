import { describe, expect, it } from "vitest";
import {
  airChangeRate,
  coldCornerHumidity,
  coolingRate,
  dailyMeans,
  dampHours,
  degreeDays,
  followsWeather,
  heatingReport,
  type ClimatePoint,
} from "@ruuvi-home/shared";

const HOUR = 3600;
const DAY = 86_400;
const point = (
  timestamp: number,
  temperature: number,
  humidity: number | null = 40,
): ClimatePoint => ({ timestamp, temperature, humidity });

// A day of means from a list of (day, mean).
const days = (...entries: [number, number][]) => new Map(entries);

describe("dailyMeans", () => {
  it("averages each day's points", () => {
    expect(dailyMeans([point(0, 20), point(HOUR, 22), point(DAY, 10)])).toEqual(
      days([0, 21], [1, 10]),
    );
  });
});

describe("followsWeather", () => {
  const outdoor = days([0, -10], [1, -5], [2, 0], [3, 5], [4, 10]);

  it.each([
    ["a room the heating holds steady", [21, 21, 21, 21, 21], 0],
    ["a room that drifts a little", [20, 20.5, 21, 21.5, 22], 0.1],
    ["an unheated room", [-8, -3, 2, 7, 12], 1],
  ])("is the slope for %s", (_name, inside, slope) => {
    const indoor = days(...inside.map((t, day): [number, number] => [day, t]));
    expect(followsWeather(indoor, outdoor)).toBe(slope);
  });

  it("cannot tell from too few days", () => {
    expect(followsWeather(days([0, 21], [1, 21]), outdoor)).toBeNull();
  });

  it("cannot tell while the weather stays the same", () => {
    const still = days([0, 1], [1, 2], [2, 1], [3, 2], [4, 1]);
    const indoor = days([0, 21], [1, 22], [2, 21], [3, 22], [4, 21]);
    expect(followsWeather(indoor, still)).toBeNull();
  });
});

describe("degreeDays", () => {
  it("adds up how much colder than 17 °C the days were", () => {
    const outdoor = days([8, 30], [9, -3], [10, 7], [11, 20]);
    expect(degreeDays(outdoor, 9)).toBe(30);
    expect(degreeDays(outdoor, 10)).toBe(10);
  });
});

describe("coolingRate", () => {
  // Newton's cooling towards 0 °C outside, losing 2 % of the difference an
  // hour: 0.4 °C an hour at 20 °C difference.
  const cooling = (from: number, hours: number, start = 21) =>
    Array.from({ length: hours + 1 }, (_, i) =>
      point(from + i * HOUR, start * Math.exp(-0.02 * i)),
    );
  const outdoor = Array.from({ length: 60 }, (_, i) => point(i * HOUR, 0));

  it("fits how fast the room cools at 20 °C difference", () => {
    expect(coolingRate(cooling(0, 6), outdoor)).toEqual({
      coolsPerHour: 0.4,
      stretches: 1,
    });
  });

  it("takes the middle of several stretches", () => {
    const warmUp = [point(7 * HOUR, 21.5)];
    const indoor = [...cooling(0, 6), ...warmUp, ...cooling(8 * HOUR, 6)];
    expect(coolingRate(indoor, outdoor).stretches).toBe(2);
  });

  it.each([
    [
      "a room that only warms",
      [point(0, 20), point(HOUR, 21), point(2 * HOUR, 22)],
    ],
    ["a stretch too short", cooling(0, 2)],
    [
      "a drift of tenths of a degree",
      [0, 1, 2, 3, 4].map((i) => point(i * HOUR, 21 - i * 0.2)),
    ],
    ["hours with a gap between", cooling(0, 6).filter((_, i) => i % 2 === 0)],
  ])("finds nothing in %s", (_name, indoor) => {
    expect(coolingRate(indoor, outdoor)).toEqual({
      coolsPerHour: null,
      stretches: 0,
    });
  });

  it("finds nothing when it is not much colder outside", () => {
    const mild = outdoor.map((p) => ({ ...p, temperature: 18 }));
    expect(coolingRate(cooling(0, 6), mild).stretches).toBe(0);
  });

  it("finds nothing without the outdoor readings of those hours", () => {
    expect(coolingRate(cooling(0, 6), []).stretches).toBe(0);
  });
});

describe("coldCornerHumidity", () => {
  it("is the room's humidity when it is as warm outside", () => {
    expect(coldCornerHumidity(21, 40, 21)).toBeCloseTo(40, 0);
  });

  it("is higher at the corner when it is cold outside", () => {
    // 21 °C and 40 % in the room, -20 °C outside: the corner is at 8.7 °C.
    expect(coldCornerHumidity(21, 40, -20)).toBeGreaterThan(80);
    expect(coldCornerHumidity(21, 25, -20)).toBeLessThan(80);
  });

  it("never treats the corner as warmer than the room", () => {
    expect(coldCornerHumidity(21, 40, 35)).toBeCloseTo(40, 0);
  });

  it("has no answer without humidity", () => {
    expect(coldCornerHumidity(21, null, 0)).toBeNull();
  });
});

describe("dampHours", () => {
  it("counts damp hours and hours of a damp cold corner", () => {
    const indoor = [
      point(0, 21, 75), // damp, and the corner too
      point(HOUR, 21, 40), // dry room, damp corner in hard frost
      point(2 * HOUR, 21, 40), // dry room, mild outside
      point(3 * HOUR, 21, null),
      point(4 * HOUR, 21, 75), // damp, no outdoor reading for the corner
    ];
    const outdoor = [
      point(0, 0),
      point(HOUR, -20),
      point(2 * HOUR, 10),
      point(3 * HOUR, 0),
    ];
    expect(dampHours(indoor, outdoor)).toEqual({
      dampHours: 2,
      coldCornerHours: 2,
    });
  });
});

describe("airChangeRate", () => {
  // CO2 falling towards 420 ppm with one air change an hour.
  const decay = (from: number, start: number, quarters: number, rate = 1) =>
    Array.from({ length: quarters + 1 }, (_, i) => ({
      timestamp: from + i * 900,
      value: 420 + (start - 420) * Math.exp((-rate * i) / 4),
    }));

  it("reads the air changes from how fast CO2 fell", () => {
    expect(airChangeRate(decay(0, 1200, 6))).toEqual({
      airChanges: 1,
      stretches: 1,
    });
  });

  it("stops before the fall flattens near outdoor air", () => {
    expect(airChangeRate(decay(0, 1200, 30, 2)).airChanges).toBe(2);
  });

  it.each([
    [
      "CO2 that only rises",
      [0, 1, 2, 3, 4].map((i) => ({ timestamp: i * 900, value: 600 + i * 50 })),
    ],
    ["a fall from a low level", decay(0, 600, 6)],
    ["a fall too short", decay(0, 1200, 2)],
    ["nothing", []],
  ])("has no answer for %s", (_name, points) => {
    expect(airChangeRate(points)).toEqual({ airChanges: null, stretches: 0 });
  });
});

describe("heatingReport", () => {
  const NOW = 40 * DAY + 12 * HOUR;
  const OUT = "c1:00:00:00:00:01";
  const ROOM = "c1:00:00:00:00:02";
  const SAUNA = "c1:00:00:00:00:03";
  const hourly = (temperature: (i: number) => number) =>
    Array.from({ length: 168 }, (_, i) =>
      point(NOW - (168 - i) * HOUR, temperature(i)),
    );
  const sixHourly = (temperature: (day: number) => number) =>
    Array.from({ length: 120 }, (_, i) =>
      point(NOW - (120 - i) * 6 * HOUR, temperature(Math.floor(i / 4))),
    );

  const report = heatingReport({
    now: NOW,
    outdoorMac: OUT,
    tags: new Map([
      [OUT, ["outdoor"]],
      [SAUNA, ["sauna"]],
    ]),
    month: new Map([
      [OUT, sixHourly((day) => -10 + (day % 10))],
      [ROOM, sixHourly((day) => 21 + (day % 10) * 0.1)],
    ]),
    week: new Map([
      [OUT, hourly(() => -5)],
      [ROOM, hourly(() => 21)],
      [SAUNA, hourly(() => 60)],
    ]),
    co2: new Map([[ROOM, []]]),
  });

  it("is about the rooms, not the outdoor sensor or the sauna", () => {
    expect(report.rooms.map((room) => room.sensorMac)).toEqual([ROOM]);
    expect(report.outdoorMac).toBe(OUT);
    expect(report.outdoorNow).toBe(-5);
  });

  it("says how each room does", () => {
    expect(report.rooms[0]).toEqual({
      sensorMac: ROOM,
      average: 21,
      follows: 0.1,
      coolsPerHour: null,
      coolingStretches: 0,
      dampHours: 0,
      coldCornerHours: 0,
    });
  });

  it("adds up the degree days of the week and the month", () => {
    expect(report.degreeDays.days).toBe(30);
    expect(report.degreeDays.month).toBeGreaterThan(report.degreeDays.week);
    expect(report.degreeDays.week).toBeGreaterThan(7 * 17);
  });

  it("lists the ventilation of the Ruuvi Airs", () => {
    expect(report.ventilation).toEqual([
      { sensorMac: ROOM, airChanges: null, stretches: 0 },
    ]);
  });
});
