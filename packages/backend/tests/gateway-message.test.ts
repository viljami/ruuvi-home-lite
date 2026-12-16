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
        temperature: 23.36,
        humidity: 46.71,
        timestamp: 1749117770,
        pressure: 987.6,
        batteryVoltage: 2953,
        txPower: 4,
        movementCounter: 33,
        measurementSequence: 4751,
        accelerationX: 100,
        accelerationY: -64,
        accelerationZ: 988,
      },
    });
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
    ["not-ruuvi", MQTT_TOPIC, gatewayPayload(1, "0201061AFF4C000215")],
  ])("rejects %s", (reason, topic, payload) => {
    expect(parseGatewayMessage(topic, payload, 0)).toEqual({
      ok: false,
      reason,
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
  it("rejects non-hex input", () => {
    expect(extractRuuviFromBle("zz9904")).toBeNull();
  });
});
