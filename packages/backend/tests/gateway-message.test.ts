import { describe, expect, it } from "vitest";
import {
  extractRuuviFromBle,
  parseGatewayMessage,
  topicParts,
} from "../src/gateway-message.js";
import {
  GATEWAY_MAC,
  MQTT_TOPIC,
  NATS_SUBJECT,
  AIR_6,
  AIR_6_PACKET,
  AIR_E1,
  AIR_E1_PACKET,
  RUUVI_BLE_DATA,
  gatewayPayload,
} from "./fixtures/gateway.js";

describe("parseGatewayMessage", () => {
  it.each([
    ["MQTT topic", MQTT_TOPIC],
    ["NATS subject", NATS_SUBJECT],
  ])("decodes a data format 5 advert from a %s", (_name, topic) => {
    const result = parseGatewayMessage(topic, gatewayPayload(1749117770), 0);
    expect(result).toEqual({
      ok: true,
      reading: {
        sensorMac: "c1:2b:3c:4d:5e:6f",
        temperature: 23.365,
        humidity: 46.7075,
        timestamp: 1749117770,
        pressure: 987.6,
        batteryVoltage: 2953,
        txPower: 4,
        movementCounter: 33,
        measurementSequence: 4751,
        accelerationX: 100,
        accelerationY: -64,
        accelerationZ: 988,
        rssi: -73,
        gatewayMac: "a1:b2:c3:d4:e5:f6",
        source: "gateway",
      },
      dataFormat: 5,
    });
  });

  it.each([
    ["no signal strength", { rssi: undefined }, null, "a1:b2:c3:d4:e5:f6"],
    [
      "a signal strength that is text",
      { rssi: "-70" },
      null,
      "a1:b2:c3:d4:e5:f6",
    ],
    ["an impossible signal strength", { rssi: 40 }, null, "a1:b2:c3:d4:e5:f6"],
    ["no gateway address", { gw_mac: undefined }, -73, null],
    ["a gateway address that is not one", { gw_mac: "<b>" }, -73, null],
  ])("accepts a message with %s", (_name, changes, rssi, gatewayMac) => {
    const message = {
      ...JSON.parse(Buffer.from(gatewayPayload(1749117770)).toString()),
      ...changes,
    };
    const result = parseGatewayMessage(
      MQTT_TOPIC,
      Buffer.from(JSON.stringify(message)),
      0,
    );
    expect(result).toMatchObject({ ok: true, reading: { rssi, gatewayMac } });
  });

  it("marks a reading copied from Ruuvi Cloud", () => {
    const result = parseGatewayMessage(
      "ruuvi.cloud.C1:2B:3C:4D:5E:6F",
      gatewayPayload(1749117770),
      0,
    );
    expect(result).toMatchObject({ ok: true, reading: { source: "cloud" } });
  });

  it.each([
    ["MQTT topic", `ruuvi/${GATEWAY_MAC}/gw_status`],
    ["NATS subject", `ruuvi.${GATEWAY_MAC}.gw_status`],
  ])("recognises the gateway's status message on a %s", (_name, topic) => {
    const payload = Buffer.from('{"state": "online"}');
    expect(parseGatewayMessage(topic, payload, 0)).toEqual({
      ok: false,
      reason: "gateway-status",
    });
  });

  it.each([
    ["text, as Ruuvi documents it", "1653668027", 1653668027],
    ["a number", 1653668027, 1653668027],
    ["not a time", "soon", 1234],
    ["zero", "0", 1234],
  ])("reads ts as %s", (_name, ts, expected) => {
    const payload = Buffer.from(JSON.stringify({ ts, data: RUUVI_BLE_DATA }));
    const result = parseGatewayMessage(NATS_SUBJECT, payload, 1234);
    expect(result.ok && result.reading.timestamp).toBe(expected);
  });

  it("uses the receive time when the gateway sends no timestamp", () => {
    const payload = Buffer.from(
      JSON.stringify({
        data: "0201061BFF990405124148FBBE780064FFC003DCA93621128FEF2E0A68DC30",
      }),
    );
    const result = parseGatewayMessage(NATS_SUBJECT, payload, 1234);
    expect(result.ok && result.reading.timestamp).toBe(1234);
  });

  it.each([
    ["too-large", MQTT_TOPIC, new Uint8Array(9000)],
    ["bad-topic", "other/topic", gatewayPayload(1)],
    ["bad-json", MQTT_TOPIC, Buffer.from("{nope")],
    ["no-data", MQTT_TOPIC, Buffer.from("{}")],
  ])("rejects %s", (reason, topic, payload) => {
    expect(parseGatewayMessage(topic, payload, 0)).toEqual({
      ok: false,
      reason,
    });
  });

  it("says what a non-Ruuvi advertisement starts with", () => {
    const apple = "0201061AFF4C000215";
    expect(
      parseGatewayMessage(MQTT_TOPIC, gatewayPayload(1, apple), 0),
    ).toEqual({ ok: false, reason: "not-ruuvi", detail: `data ${apple}` });
  });

  it("names a Ruuvi data format it does not know", () => {
    const packet = "0201060BFF9904C5ABCDEF01234567";
    expect(
      parseGatewayMessage(MQTT_TOPIC, gatewayPayload(1, packet), 0),
    ).toEqual({
      ok: false,
      reason: "unsupported-format",
      detail: "format 0xC5, 8 bytes",
    });
  });
});

describe("topicParts", () => {
  it("splits on / for MQTT and on . for NATS", () => {
    expect(topicParts("ruuvi/a/b")).toEqual(["ruuvi", "a", "b"]);
    expect(topicParts("ruuvi.a.b")).toEqual(["ruuvi", "a", "b"]);
  });
});

describe("extractRuuviFromBle", () => {
  it.each([
    ["a RuuviTag (format 5)", RUUVI_BLE_DATA, RUUVI_BLE_DATA.slice(14)],
    ["a Ruuvi Air (format 6), after a service UUID", AIR_6_PACKET, AIR_6],
    ["a Ruuvi Air (format E1)", AIR_E1_PACKET, AIR_E1],
    ["lowercase hex", AIR_E1_PACKET.toLowerCase(), AIR_E1],
  ])("finds the payload of %s", (_name, packet, payload) => {
    expect(extractRuuviFromBle(packet)).toBe(payload);
  });

  it("skips 99 04 inside another structure's data", () => {
    // A complete local name "\x99\x04AB" comes first.
    expect(extractRuuviFromBle(`0509990441422BFF9904${AIR_E1}`)).toBe(AIR_E1);
  });

  it.each([
    ["non-hex input", "zz9904"],
    ["an odd number of hex digits", "0201061"],
    ["another company's manufacturer data", "0201061AFF4C000215"],
    ["a structure longer than the packet", "0201061BFF990405"],
    ["a zero-length structure", "00FF9904"],
    ["an advertisement too long to be one", "00".repeat(256)],
  ])("rejects %s", (_name, packet) => {
    expect(extractRuuviFromBle(packet)).toBeNull();
  });
});

describe("parseGatewayMessage with a Ruuvi Air", () => {
  it("keeps the air quality fields of format E1", () => {
    const result = parseGatewayMessage(
      MQTT_TOPIC,
      gatewayPayload(1749117770, AIR_E1_PACKET),
      0,
    );
    expect(result).toMatchObject({
      ok: true,
      dataFormat: 0xe1,
      reading: {
        sensorMac: "c1:2b:3c:4d:5e:6f",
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
        calibrating: false,
        measurementSequence: 0xdecdee,
        batteryVoltage: null,
      },
    });
  });

  it("reads format 6 too", () => {
    const result = parseGatewayMessage(
      MQTT_TOPIC,
      gatewayPayload(1749117770, AIR_6_PACKET),
      0,
    );
    expect(result).toMatchObject({
      ok: true,
      dataFormat: 6,
      reading: { co2: 201, pm25: 11.2, pm1: null, measurementSequence: 205 },
    });
  });

  it("gives a RuuviTag reading no air quality fields", () => {
    const result = parseGatewayMessage(MQTT_TOPIC, gatewayPayload(1), 0);
    expect(result.ok && "co2" in result.reading).toBe(false);
  });
});
