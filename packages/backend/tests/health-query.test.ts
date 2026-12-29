import { describe, expect, it } from "vitest";
import { healthQuery, parseHealthFacts } from "../src/health/health-query.js";

const HOUR = 3600;
const NOW = 500 * HOUR + 1800; // half past an hour

// One hour's bucket, `hoursAgo` whole hours before the current one.
const hour = (
  hoursAgo: number,
  heard: number,
  first: number,
  last: number,
  more: Record<string, unknown> = {},
) => ({
  key: (500 - hoursAgo) * HOUR * 1000,
  doc_count: heard,
  first: { value: first },
  last: { value: last },
  heard: { value: heard },
  battery: { value: 2950.4 },
  temperature: { value: 21.26 },
  ...more,
});

const body = (hours: unknown[], more: Record<string, unknown> = {}) => ({
  aggregations: {
    sensors: {
      buckets: [
        {
          key: "aa",
          lastSeen: { value: (NOW - 20) * 1000 },
          rssi: { value: -71.6 },
          hours: { buckets: hours },
          ...more,
        },
      ],
    },
  },
});

describe("healthQuery", () => {
  it("asks about the last day, without readings copied from Ruuvi Cloud", () => {
    const query: any = healthQuery(NOW);
    expect(query.query.bool.filter[0].range.timestamp).toEqual({
      gte: NOW - 24 * HOUR,
      format: "epoch_second",
    });
    expect(query.query.bool.must_not).toEqual([{ term: { source: "cloud" } }]);
    expect(query.size).toBe(0);
  });
});

describe("parseHealthFacts", () => {
  it("reads a sensor's last day", () => {
    expect(
      parseHealthFacts(
        body([hour(1, 2800, 1, 2800), hour(0, 1400, 2801, 4200)]),
        NOW,
      ),
    ).toEqual([
      {
        sensorMac: "aa",
        lastSeen: NOW - 20,
        temperature: 21.3,
        batteryVoltage: 2950,
        rssi: -72,
        received: 1,
      },
    ]);
  });

  it.each([
    [
      "a third heard",
      [hour(2, 100, 1, 300), hour(1, 100, 301, 600), hour(0, 50, 601, 750)],
      0.33,
    ],
    [
      "one hour in which the counter started over",
      [
        hour(2, 2800, 1, 2800),
        hour(1, 2800, 5, 65000),
        hour(0, 1400, 2800, 4199),
      ],
      1,
    ],
    [
      "hours in which nothing was heard",
      [
        hour(4, 2800, 1, 2800),
        { ...hour(3, 0, 0, 0), doc_count: 0 },
        hour(0, 1400, 1, 1400),
      ],
      0,
    ],
    ["the same measurement heard many times", [hour(0, 900, 1, 300)], 1],
    ["a single reading", [hour(0, 1, 7, 7)], null],
    [
      "no measurement numbers",
      [hour(0, 50, 0, 0, { first: { value: null }, last: { value: null } })],
      null,
    ],
  ])("with %s, the share heard is %s", (_name, hours, received) => {
    expect(parseHealthFacts(body(hours), NOW)[0]!.received).toBe(received);
  });

  it("has no battery or signal for a sensor that sends none", () => {
    const [facts] = parseHealthFacts(
      body([hour(0, 10, 1, 10, { battery: { value: null } })], {
        rssi: { value: null },
      }),
      NOW,
    );
    expect(facts).toMatchObject({ batteryVoltage: null, rssi: null });
  });

  it("returns nothing for an empty answer", () => {
    expect(parseHealthFacts({}, NOW)).toEqual([]);
    expect(parseHealthFacts(undefined, NOW)).toEqual([]);
  });
});
