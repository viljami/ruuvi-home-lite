import { describe, expect, it } from "vitest";
import {
  readingDocument,
  readingId,
  readingsIndexBody,
  readingsMappingUpdate,
  retentionSettings,
  retentionStart,
} from "../src/edgewit/readings-index.js";

describe("readings index", () => {
  it("expires readings by their timestamp after the retention days", () => {
    const body: any = readingsIndexBody(1095);
    expect(body.settings).toMatchObject({
      "index.data.retention": "1095",
      "index.timestamp_field": "timestamp",
    });
    expect(body.mappings.properties.timestamp).toEqual({
      type: "date",
      format: "epoch_second",
    });
    expect(body.mappings.dynamic).toBe("strict");
    expect(retentionSettings(30)).toEqual({ "index.data.retention": "30" });
  });

  it("maps the Ruuvi Air fields, and adds them to an older index", () => {
    const body: any = readingsIndexBody(1095);
    expect(body.mappings.properties).toMatchObject({
      pm1: { type: "float" },
      pm25: { type: "float" },
      pm4: { type: "float" },
      pm10: { type: "float" },
      luminosity: { type: "float" },
      co2: { type: "integer" },
      vocIndex: { type: "integer" },
      noxIndex: { type: "integer" },
      calibrating: { type: "boolean" },
    });
    expect(readingsMappingUpdate()).toEqual({
      properties: body.mappings.properties,
    });
  });

  it("starts the retention window whole days before now", () => {
    expect(retentionStart(1_000_000_000, 1)).toBe(1_000_000_000 - 86_400);
    expect(retentionStart(1_000_000_000, 1095)).toBe(
      1_000_000_000 - 1095 * 86_400,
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

  it("keeps a Ruuvi Air's fields, a false calibration flag included", () => {
    const air = {
      ...reading,
      pm25: 11.2,
      pm1: null,
      co2: 201,
      vocIndex: 10,
      noxIndex: 2,
      luminosity: 13027,
      calibrating: false,
    };
    expect(readingDocument(air)).toMatchObject({
      pm25: 11.2,
      co2: 201,
      vocIndex: 10,
      noxIndex: 2,
      luminosity: 13027,
      calibrating: false,
    });
    expect(readingDocument(air)).not.toHaveProperty("pm1");
  });
});
