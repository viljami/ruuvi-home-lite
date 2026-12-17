import { describe, expect, it } from "vitest";
import { decodeRuuvi } from "../src/ruuvi-decoder.js";

// Test vectors from docs.ruuvi.com (communication/bluetooth-advertisements)
// and the unit tests of Ruuvi's reference implementation, ruuvi.endpoints.c.

const NOT_AIR = {
  pm1: null,
  pm25: null,
  pm4: null,
  pm10: null,
  co2: null,
  vocIndex: null,
  noxIndex: null,
  luminosity: null,
  calibrating: null,
};
const NOT_TAG = {
  batteryVoltage: null,
  txPower: null,
  movementCounter: null,
  accelerationX: null,
  accelerationY: null,
  accelerationZ: null,
};

describe("data format 5 (RuuviTag)", () => {
  it.each([
    [
      "valid",
      "0512FC5394C37C0004FFFC040CAC364200CDCBB8334C884F",
      {
        temperature: 24.3,
        humidity: 53.49,
        pressure: 1000.44,
        accelerationX: 4,
        accelerationY: -4,
        accelerationZ: 1036,
        txPower: 4,
        batteryVoltage: 2977,
        movementCounter: 66,
        measurementSequence: 205,
        mac: "cbb8334c884f",
      },
    ],
    [
      "maximum",
      "057FFFFFFEFFFE7FFF7FFF7FFFFFDEFEFFFECBB8334C884F",
      {
        temperature: 163.835,
        humidity: 163.835,
        pressure: 1155.34,
        accelerationX: 32767,
        accelerationY: 32767,
        accelerationZ: 32767,
        txPower: 20,
        batteryVoltage: 3646,
        movementCounter: 254,
        measurementSequence: 65534,
        mac: "cbb8334c884f",
      },
    ],
    [
      "minimum",
      "058001000000008001800180010000000000CBB8334C884F",
      {
        temperature: -163.835,
        humidity: 0,
        pressure: 500,
        accelerationX: -32767,
        accelerationY: -32767,
        accelerationZ: -32767,
        txPower: -40,
        batteryVoltage: 1600,
        movementCounter: 0,
        measurementSequence: 0,
        mac: "cbb8334c884f",
      },
    ],
    [
      "not available",
      "058000FFFFFFFF800080008000FFFFFFFFFFFFFFFFFFFFFF",
      {
        temperature: null,
        humidity: null,
        pressure: null,
        accelerationX: null,
        accelerationY: null,
        accelerationZ: null,
        txPower: null,
        batteryVoltage: null,
        movementCounter: null,
        measurementSequence: null,
        mac: null,
      },
    ],
  ])("decodes the %s vector", (_name, hex, expected) => {
    expect(decodeRuuvi(hex)).toEqual({
      dataFormat: 5,
      ...NOT_AIR,
      ...expected,
    });
  });
});

describe("data format 3 (RAWv1, old RuuviTag firmware)", () => {
  it("decodes the documented example", () => {
    expect(decodeRuuvi("03291A1ECE1EFC18F94202CA0B53")).toEqual({
      dataFormat: 3,
      ...NOT_AIR,
      humidity: 20.5,
      temperature: 26.3,
      pressure: 1027.66,
      accelerationX: -1000,
      accelerationY: -1726,
      accelerationZ: 714,
      batteryVoltage: 2899,
      txPower: null,
      movementCounter: null,
      measurementSequence: null,
      mac: null,
    });
  });

  it("reads the sign bit of a negative temperature", () => {
    expect(decodeRuuvi("0300FF6300008001800180010000")?.temperature).toBe(
      -127.99,
    );
  });
});

describe("data format 6 (Ruuvi Air)", () => {
  it("decodes the valid vector", () => {
    const decoded = decodeRuuvi("06170C5668C79E007000C90501D94ACD004C884F");
    expect(decoded).toEqual({
      dataFormat: 6,
      ...NOT_TAG,
      temperature: 29.5,
      humidity: 55.3,
      pressure: 1011.02,
      pm1: null,
      pm25: 11.2,
      pm4: null,
      pm10: null,
      co2: 201,
      vocIndex: 10,
      noxIndex: 2,
      luminosity: expect.closeTo(13026.67, 1),
      measurementSequence: 205,
      calibrating: false,
      mac: "4c884f",
    });
  });

  it("decodes the maximum vector, with the ninth bits in the flags", () => {
    expect(
      decodeRuuvi("067FFF9C40FFFEFFFEFFFEFAFAFEFFFF07FFFFFF"),
    ).toMatchObject({
      temperature: 163.835,
      humidity: 100,
      pressure: 1155.34,
      pm25: 6553.4,
      co2: 65534,
      vocIndex: 500,
      noxIndex: 500,
      luminosity: 65535,
      measurementSequence: 255,
      calibrating: true,
      mac: null,
    });
  });

  it("decodes the not-available vector", () => {
    expect(
      decodeRuuvi("068000FFFFFFFFFFFFFFFFFFFFFFFFFFD0FFFFFF"),
    ).toMatchObject({
      temperature: null,
      humidity: null,
      pressure: null,
      pm25: null,
      co2: null,
      vocIndex: null,
      noxIndex: null,
      luminosity: null,
      calibrating: false,
    });
  });
});

describe("data format E1 (Ruuvi Air, extended advertisement)", () => {
  it("decodes the valid vector", () => {
    const hex =
      "E1170C5668C79E0065007004BD11CA00C9050113E0AC3D4A9CDECDEE00FFFFFFFFFFCBB8334C884F";
    expect(decodeRuuvi(hex)).toEqual({
      dataFormat: 0xe1,
      ...NOT_TAG,
      temperature: 29.5,
      humidity: 55.3,
      pressure: 1011.02,
      pm1: 10.1,
      pm25: 11.2,
      pm4: 121.3,
      pm10: 455.4,
      co2: 201,
      vocIndex: 10,
      noxIndex: 2,
      luminosity: 13027,
      measurementSequence: 0xdecdee,
      calibrating: false,
      mac: "cbb8334c884f",
    });
  });

  it("decodes the maximum vector", () => {
    const hex =
      "E17FFF9C40FFFEFFFEFFFEFFFEFFFEFFFEFAFADC28F0FFFFFFFFFFFE07FFFFFFFFFFFFFFFFFFFFFF";
    expect(decodeRuuvi(hex)).toMatchObject({
      temperature: 163.835,
      humidity: 100,
      pressure: 1155.34,
      pm1: 6553.4,
      pm25: 6553.4,
      pm4: 6553.4,
      pm10: 6553.4,
      co2: 65534,
      vocIndex: 500,
      noxIndex: 500,
      luminosity: 144284,
      measurementSequence: 0xfffffe,
      calibrating: true,
      mac: null,
    });
  });

  it("decodes the not-available vector", () => {
    const hex =
      "E18000FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF8FFFFFFFFFFFFFFFFFFFFFF";
    expect(decodeRuuvi(hex)).toMatchObject({
      temperature: null,
      humidity: null,
      pressure: null,
      pm1: null,
      pm25: null,
      pm4: null,
      pm10: null,
      co2: null,
      vocIndex: null,
      noxIndex: null,
      luminosity: null,
      measurementSequence: null,
      calibrating: false,
      mac: null,
    });
  });
});

describe("decodeRuuvi", () => {
  it.each([
    ["an unknown format", "04ABCDEF"],
    ["a format 5 payload cut short", "0512FC5394C37C0004FFFC040CAC3642"],
    ["a format E1 payload cut short", "E1170C5668C79E0065007004BD11CA00C9"],
    ["odd-length hex", "0512F"],
    ["not hex", "05ZZ"],
    ["nothing", ""],
  ])("refuses %s", (_name, hex) => {
    expect(decodeRuuvi(hex)).toBeNull();
  });
});
