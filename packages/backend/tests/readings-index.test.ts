import { describe, expect, it } from "vitest";
import {
  indicesPastRetention,
  indicesToEnsure,
  readingDocument,
  readingId,
  readingsIndexName,
  retentionStart,
} from "../src/edgewit/readings-index.js";

const at = (iso: string) => Date.parse(iso) / 1000;

describe("monthly readings indices", () => {
  it("names the index by UTC month", () => {
    expect(readingsIndexName("r", at("2026-12-31T23:59:59Z"))).toBe(
      "r-2026.12",
    );
    expect(readingsIndexName("r", at("2027-01-01T00:00:00Z"))).toBe(
      "r-2027.01",
    );
  });

  it("ensures the current and the next month, across a year end", () => {
    expect(indicesToEnsure("r", at("2026-12-15T12:00:00Z"))).toEqual([
      "r-2026.12",
      "r-2027.01",
    ]);
  });

  it.each([
    // now, retention months, expected deletions
    ["2026-12-15T00:00:00Z", 36, ["r-2023.10", "r-2023.11"]],
    ["2027-01-01T00:00:00Z", 36, ["r-2023.10", "r-2023.11", "r-2023.12"]],
    [
      "2026-12-15T00:00:00Z",
      1,
      ["r-2023.10", "r-2023.11", "r-2023.12", "r-2026.10"],
    ],
  ])(
    "at %s with %i months keeps every month that ended within the window",
    (now, months, expected) => {
      const existing = [
        "r-2023.10",
        "r-2023.11",
        "r-2023.12",
        "r-2026.10",
        "r-2026.11",
        "r-2026.12",
        "other-2000.01",
        "r-backup",
      ];
      expect(
        indicesPastRetention(
          "r",
          existing,
          at(now as string),
          months as number,
        ),
      ).toEqual(expected);
    },
  );
});

describe("retention start", () => {
  it("is the first day of the oldest month the retention job keeps", () => {
    const now = at("2026-12-15T00:00:00Z");
    expect(retentionStart(now, 36)).toBe(at("2023-12-01T00:00:00Z"));
    expect(retentionStart(at("2027-01-01T00:00:00Z"), 1)).toBe(
      at("2026-12-01T00:00:00Z"),
    );
    // Its month survives the retention job; the month before does not.
    expect(indicesPastRetention("r", ["r-2023.11", "r-2023.12"], now, 36)).toEqual(
      ["r-2023.11"],
    );
  });
});

describe("reading documents", () => {
  const reading = {
    sensorMac: "aa:bb",
    temperature: 21.5,
    humidity: null,
    timestamp: 100,
    pressure: 1000,
    batteryVoltage: 3000,
    txPower: 4,
    movementCounter: null,
    measurementSequence: 7,
    accelerationX: null,
    accelerationY: null,
    accelerationZ: Number.NaN,
  };

  it("has an id that is the same for the same advert", () => {
    expect(readingId(reading)).toBe("aa:bb-100-7");
    expect(readingId({ ...reading, measurementSequence: null })).toBe(
      "aa:bb-100-x",
    );
  });

  it("leaves out missing and NaN values", () => {
    expect(readingDocument(reading)).toEqual({
      sensorMac: "aa:bb",
      timestamp: 100,
      temperature: 21.5,
      pressure: 1000,
      batteryVoltage: 3000,
      txPower: 4,
      measurementSequence: 7,
    });
  });
});
