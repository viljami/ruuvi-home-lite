// A real Ruuvi Gateway MQTT payload (data format 5), as published to
// ruuvi/<gateway mac>/<tag mac>. Timestamps are rewritten per test.
export const GATEWAY_MAC = "A1:B2:C3:D4:E5:F6";
export const TAG_MAC = "C1:2B:3C:4D:5E:6F";
export const RUUVI_BLE_DATA =
  "0201061BFF990405124148FBBE780064FFC003DCA93621128FEF2E0A68DC30";

// Ruuvi Air advertisements, payloads from Ruuvi's test vectors: the legacy
// one (flags, the 16-bit service UUID FC98, then manufacturer data with
// format 6) and the extended one (manufacturer data with format E1).
export const AIR_6 = "06170C5668C79E007000C90501D94ACD004C884F";
export const AIR_E1 =
  "E1170C5668C79E0065007004BD11CA00C9050113E0AC3D4A9CDECDEE00FFFFFFFFFFCBB8334C884F";
export const AIR_6_PACKET = `020106030398FC17FF9904${AIR_6}`;
export const AIR_E1_PACKET = `2BFF9904${AIR_E1}`;

export function gatewayPayload(
  ts: number,
  data: string = RUUVI_BLE_DATA,
): Uint8Array {
  return Buffer.from(
    JSON.stringify({
      gw_mac: GATEWAY_MAC,
      rssi: -73,
      aoa: [],
      gwts: ts,
      ts,
      data,
      coords: "",
    }),
  );
}

export const NATS_SUBJECT = `ruuvi.${GATEWAY_MAC}.${TAG_MAC}`;
export const MQTT_TOPIC = `ruuvi/${GATEWAY_MAC}/${TAG_MAC}`;
