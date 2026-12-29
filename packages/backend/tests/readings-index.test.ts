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
      rssi: { type: "integer" },
      gatewayMac: { type: "keyword" },
      source: { type: "keyword" },
      dewPoint: { type: "float" },
      absoluteHumidity: { type: "float" },
      airScore: { type: "float" },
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

  it("adds what is worked out from the reading", () => {
    const doc = readingDocument({
      ...reading,
      temperature: 20,
      humidity: 50,
      co2: 600,
      pm25: 6,
      calibrating: false,
    });
    expect(doc).toMatchObject({
      dewPoint: 9.26,
      absoluteHumidity: 8.62,
      airScore: 86.16,
    });
  });

  it.each([
    ["humidity", { humidity: null }, "dewPoint"],
    ["humidity", { humidity: null }, "absoluteHumidity"],
    ["CO2", { co2: null, pm25: 5 }, "airScore"],
    ["PM2.5", { co2: 500 }, "airScore"],
    [
      "a finished calibration",
      { co2: 500, pm25: 5, calibrating: true },
      "airScore",
    ],
  ])("without %s there is no %s", (_name, values, field) => {
    expect(readingDocument({ ...reading, ...values })).not.toHaveProperty(
      field,
    );
  });

  it("keeps where a reading came from", () => {
    const doc = readingDocument({
      ...reading,
      rssi: -71,
      gatewayMac: "a1:b2:c3:d4:e5:f6",
      source: "gateway",
    });
    expect(doc).toMatchObject({
      rssi: -71,
      gatewayMac: "a1:b2:c3:d4:e5:f6",
      source: "gateway",
    });
    expect(
      readingDocument({ ...reading, rssi: null, gatewayMac: null }),
    ).not.toHaveProperty("rssi");
  });
});
