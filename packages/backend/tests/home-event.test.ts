import { describe, expect, it } from "vitest";
import {
  episodes,
  eventTitle,
  eventValueWords,
  mergeEpisodes,
  settleValue,
  type HomeEvent,
  type ScoredInterval,
} from "@ruuvi-home/shared";

const MAC = "c1:00:00:00:00:04";
const interval = (
  start: number,
  score: number,
  changes: Partial<ScoredInterval> = {},
): ScoredInterval => ({
  kind: "climate",
  sensorMac: MAC,
  start,
  end: start + 600,
  score,
  values: [{ name: "temperature", value: 20 + score }],
  ...changes,
});

describe("episodes", () => {
  it("joins unusual intervals that follow each other, and keeps the peak", () => {
    const found = episodes([
      interval(0, 2.1),
      interval(600, 3.4),
      interval(1200, 2.2),
      interval(1800, 1.2),
    ]);
    expect(found).toEqual([
      {
        kind: "climate",
        sensorMac: MAC,
        start: 0,
        end: 1800,
        score: 3.4,
        values: [{ name: "temperature", value: 23.4, low: 22.1, high: 23.4 }],
      },
    ]);
  });

  it("knows how low and how high each value went", () => {
    const heat = (start: number, value: number) =>
      interval(start, 3, { values: [{ name: "temperature", value }] });
    // The first unusual interval is already in the heat.
    const [sauna] = episodes([heat(0, 70), heat(600, 74), heat(1200, 21)]);
    expect(sauna?.values).toEqual([
      { name: "temperature", value: 21, low: 21, high: 74 },
    ]);
  });

  it.each([
    [
      "never reaches an event's score",
      [interval(0, 2.1), interval(600, 2.4)],
      0,
    ],
    ["has a long calm between", [interval(0, 3), interval(6000, 3)], 2],
    ["has a short calm between", [interval(0, 3), interval(1800, 3)], 1],
    [
      "is of two sensors",
      [interval(0, 3), interval(0, 3, { sensorMac: "aa" })],
      2,
    ],
    [
      "is of two detectors",
      [interval(0, 3), interval(600, 3, { kind: "air" })],
      2,
    ],
  ])("when it %s", (_name, intervals, count) => {
    expect(episodes(intervals)).toHaveLength(count);
  });
});

describe("mergeEpisodes", () => {
  const [first] = episodes([interval(0, 3)]);

  it("makes an open event of a new episode", () => {
    const { events, created, changed } = mergeEpisodes([], [first!]);
    expect(created).toHaveLength(1);
    expect(changed).toEqual([]);
    expect(events[0]).toMatchObject({
      id: "climate-c10000000004-0",
      status: "open",
      start: 0,
      end: 600,
      values: [{ name: "temperature", value: 23, usual: null }],
    });
  });

  it("lets a known event grow and keeps what people wrote", () => {
    const known: HomeEvent = {
      ...mergeEpisodes([], [first!]).events[0]!,
      label: "Sauna",
      status: "resolved",
      values: [{ name: "temperature", value: 23, usual: 21 }],
    };
    const [longer] = episodes([interval(0, 3), interval(600, 4)]);
    const { events, created, changed } = mergeEpisodes([known], [longer!]);
    expect(created).toEqual([]);
    expect(changed).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: known.id,
      label: "Sauna",
      status: "resolved",
      end: 1200,
      score: 4,
      values: [{ name: "temperature", value: 24, usual: 21 }],
    });
  });

  it("shows the end of the range that is further from usual", () => {
    const heat = (start: number, value: number) =>
      interval(start, 3, { values: [{ name: "temperature", value }] });
    const known: HomeEvent = {
      ...mergeEpisodes([], episodes([heat(0, 70)])).events[0]!,
      values: [
        { name: "temperature", value: 70, usual: 21.4, low: 70, high: 70 },
      ],
    };
    const [whole] = episodes([heat(0, 70), heat(600, 74), heat(1200, 21)]);
    const { events } = mergeEpisodes([known], [whole!]);
    expect(events[0]?.values).toEqual([
      { name: "temperature", value: 74, usual: 21.4, low: 21, high: 74 },
    ]);
  });

  it.each([
    [{ value: 21, usual: 21.4, low: 21, high: 74 }, 74],
    [{ value: 20, usual: 21, low: 12, high: 22 }, 12],
    [{ value: 20, usual: null, low: 12, high: 22 }, 20],
    [{ value: 20, usual: 21 }, 20],
  ])("settles %j on %s", (value, shown) => {
    expect(settleValue({ name: "temperature", ...value }).value).toBe(shown);
  });

  it("changes nothing when it has seen the episode", () => {
    const { events } = mergeEpisodes([], [first!]);
    const again = mergeEpisodes(events, [first!]);
    expect(again.created).toEqual([]);
    expect(again.changed).toEqual([]);
    expect(again.events).toEqual(events);
  });
});

describe("an event in words", () => {
  const event = (values: HomeEvent["values"], label?: string): HomeEvent => ({
    id: "x",
    kind: "climate",
    sensorMac: MAC,
    start: 0,
    end: 600,
    score: 3,
    status: "open",
    values,
    ...(label ? { label } : {}),
  });

  it.each([
    [
      [{ name: "temperature", value: 72.9, usual: 21.4 }],
      "Temperature unusually high",
    ],
    [
      [{ name: "temperature", value: 12, usual: 21.4 }],
      "Temperature unusually low",
    ],
    [
      [
        { name: "temperature", value: 21, usual: 20.5 },
        { name: "humidity", value: 70, usual: 35 },
      ],
      "Humidity unusually high",
    ],
    [[{ name: "co2", value: 640, usual: 600 }], "Unusual CO₂"],
    [[{ name: "pm25", value: 38, usual: null }], "Unusual fine particles"],
    [[], "Unusual readings"],
  ])("names %j %s", (values, title) => {
    expect(eventTitle(event(values))).toBe(title);
  });

  it("uses the people's own name when it has one", () => {
    expect(eventTitle(event([], "Sauna evening"))).toBe("Sauna evening");
  });

  it("says a value with its usual level", () => {
    expect(
      eventValueWords({ name: "temperature", value: 72.94, usual: 21.4 }),
    ).toBe("72.9 °C, usually about 21.4 °C");
    expect(eventValueWords({ name: "co2", value: 1450, usual: null })).toBe(
      "1450 ppm",
    );
  });
});
