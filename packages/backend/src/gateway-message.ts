import { decodeRuuvi, type RuuviDataFormat } from "./ruuvi-decoder.js";
import type { ExtendedSensorReading } from "@ruuvi-home/shared";

// Parses one Ruuvi Gateway message, as stored in the JetStream stream, into
// a sensor reading.

const MAX_MESSAGE_BYTES = 8192;
const MAX_TOPIC_LENGTH = 256;
// A legacy advertisement holds 31 bytes and an extended one (format E1)
// up to 255; anything longer is not a single advertisement.
const MAX_BLE_HEX_LENGTH = 510;
const MANUFACTURER_DATA = 0xff;
const RUUVI_COMPANY_ID = 0x0499; // sent little endian: 99 04

export type ParseFailure =
  | "gateway-status"
  | "too-large"
  | "bad-topic"
  | "bad-json"
  | "no-data"
  | "not-ruuvi"
  | "unsupported-format"
  | "no-temperature";

export type ParseResult =
  | { ok: true; reading: ExtendedSensorReading; dataFormat: RuuviDataFormat }
  // `detail`, for the log: the start of the advertisement, or the format.
  | { ok: false; reason: ParseFailure; detail?: string };

// The gateway's own online/offline messages: `<prefix>/gw_status`.
const GATEWAY_STATUS_TOPIC = "gw_status";

// Accepts an MQTT topic (`ruuvi/<gw>/<tag>`) or the NATS subject the NATS
// MQTT server turns it into (`ruuvi.<gw>.<tag>`).
export function topicParts(topicOrSubject: string): string[] {
  const separator = topicOrSubject.includes("/") ? "/" : ".";
  return topicOrSubject.split(separator);
}

// Readings copied from Ruuvi Cloud come in on `ruuvi.cloud.<tag>`, in the
// gateway's message format (see cloud/).
const CLOUD_SOURCE = "cloud";

export const cloudSubject = (sensorMac: string): string =>
  `ruuvi.${CLOUD_SOURCE}.${sensorMac.toUpperCase()}`;

export function isCloudTopic(topicOrSubject: string): boolean {
  const parts = topicParts(topicOrSubject);
  return parts.length === 3 && parts[1] === CLOUD_SOURCE;
}

// Ruuvi documents the gateway's `ts` as text ("1653668027"); a number is
// accepted too. Null when there is no usable time.
function measuredAt(ts: unknown): number | null {
  const seconds =
    typeof ts === "string" && /^\d{1,12}$/.test(ts) ? Number(ts) : ts;
  return typeof seconds === "number" && seconds > 0
    ? Math.floor(seconds)
    : null;
}

// dBm as a BLE radio can report it; anything else is no reading.
function signalStrength(rssi: unknown): number | null {
  return typeof rssi === "number" &&
    Number.isInteger(rssi) &&
    rssi >= -127 &&
    rssi <= 20
    ? rssi
    : null;
}

function macAddress(mac: unknown): string | null {
  return typeof mac === "string" && /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(mac)
    ? mac.toLowerCase()
    : null;
}

export function isValidTopic(topicOrSubject: string): boolean {
  return (
    topicOrSubject.length > 0 &&
    topicOrSubject.length <= MAX_TOPIC_LENGTH &&
    topicParts(topicOrSubject)[0] === "ruuvi"
  );
}

// The Ruuvi payload (format byte first) of an advertisement, as hex: the
// manufacturer specific data with company id 0x0499. The advertisement is
// a list of structures, each a length byte, a type byte and length - 1
// bytes of data; walking them never mistakes data bytes for a header.
export function extractRuuviFromBle(bleHex: string): string | null {
  if (
    bleHex.length > MAX_BLE_HEX_LENGTH ||
    !/^([0-9A-Fa-f]{2})*$/.test(bleHex)
  ) {
    return null;
  }
  const bytes = Buffer.from(bleHex, "hex");
  let at = 0;
  while (at < bytes.length) {
    const length = bytes[at]!;
    const end = at + 1 + length;
    if (length === 0 || end > bytes.length) {
      return null;
    }
    if (
      length >= 4 &&
      bytes[at + 1] === MANUFACTURER_DATA &&
      bytes.readUInt16LE(at + 2) === RUUVI_COMPANY_ID
    ) {
      return bytes
        .subarray(at + 4, end)
        .toString("hex")
        .toUpperCase();
    }
    at = end;
  }
  return null;
}

function sensorMacFromTopic(parts: string[], fallback: string): string {
  // ruuvi/<gateway>/<tag> or legacy ruuvi/<tag>
  const fromTopic = parts.length >= 3 ? parts[2] : parts[1];
  return (fromTopic || fallback).toLowerCase();
}

export function parseGatewayMessage(
  topicOrSubject: string,
  payload: Uint8Array,
  nowSeconds: number,
): ParseResult {
  if (payload.length > MAX_MESSAGE_BYTES) {
    return { ok: false, reason: "too-large" };
  }
  if (!isValidTopic(topicOrSubject)) {
    return { ok: false, reason: "bad-topic" };
  }
  if (topicParts(topicOrSubject).at(-1) === GATEWAY_STATUS_TOPIC) {
    return { ok: false, reason: "gateway-status" };
  }

  let gateway: unknown;
  try {
    gateway = JSON.parse(Buffer.from(payload).toString("utf8"));
  } catch {
    return { ok: false, reason: "bad-json" };
  }
  if (!gateway || typeof gateway !== "object") {
    return { ok: false, reason: "bad-json" };
  }
  const { data, ts, rssi, gw_mac } = gateway as {
    data?: unknown;
    ts?: unknown;
    rssi?: unknown;
    gw_mac?: unknown;
  };
  if (typeof data !== "string") {
    return { ok: false, reason: "no-data" };
  }

  const ruuviHex = extractRuuviFromBle(data);
  if (!ruuviHex) {
    return {
      ok: false,
      reason: "not-ruuvi",
      detail: `data ${data.slice(0, 64)}`,
    };
  }
  const decoded = decodeRuuvi(ruuviHex);
  if (!decoded) {
    return {
      ok: false,
      reason: "unsupported-format",
      detail: `format 0x${ruuviHex.slice(0, 2)}, ${ruuviHex.length / 2} bytes`,
    };
  }
  if (decoded.temperature === null) {
    return { ok: false, reason: "no-temperature" };
  }

  const timestamp = measuredAt(ts) ?? nowSeconds;

  return {
    ok: true,
    reading: {
      sensorMac: sensorMacFromTopic(
        topicParts(topicOrSubject),
        decoded.mac || "unknown",
      ),
      temperature: decoded.temperature,
      humidity: decoded.humidity ?? null,
      timestamp,
      pressure: decoded.pressure,
      batteryVoltage: decoded.batteryVoltage,
      txPower: decoded.txPower,
      movementCounter: decoded.movementCounter,
      measurementSequence: decoded.measurementSequence,
      accelerationX: decoded.accelerationX,
      accelerationY: decoded.accelerationY,
      accelerationZ: decoded.accelerationZ,
      rssi: signalStrength(rssi),
      gatewayMac: macAddress(gw_mac),
      source: isCloudTopic(topicOrSubject) ? "cloud" : "gateway",
      ...(decoded.dataFormat === 6 || decoded.dataFormat === 0xe1
        ? {
            pm1: decoded.pm1,
            pm25: decoded.pm25,
            pm4: decoded.pm4,
            pm10: decoded.pm10,
            co2: decoded.co2,
            vocIndex: decoded.vocIndex,
            noxIndex: decoded.noxIndex,
            luminosity: decoded.luminosity,
            calibrating: decoded.calibrating,
          }
        : {}),
    },
    dataFormat: decoded.dataFormat,
  };
}
