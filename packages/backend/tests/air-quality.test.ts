import { describe, expect, it } from "vitest";
import { pickAirQuality } from "../src/air-quality.js";

describe("pickAirQuality", () => {
  it("keeps a Ruuvi Air's numbers and calibration flag", () => {
    expect(
      pickAirQuality({
        co2: 650,
        pm25: 3.1,
        pm1: null,
        vocIndex: Number.NaN,
        calibrating: false,
      }),
    ).toEqual({ co2: 650, pm25: 3.1, calibrating: false });
  });

  it("gives nothing for a RuuviTag", () => {
    expect(pickAirQuality({})).toEqual({});
  });
});
