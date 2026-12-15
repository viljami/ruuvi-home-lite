// A real Ruuvi Gateway MQTT payload (data format 5), as published to
// ruuvi/<gateway mac>/<tag mac>. Timestamps are rewritten per test.
export const GATEWAY_MAC = "A1:B2:C3:D4:E5:F6";
export const TAG_MAC = "C1:2B:3C:4D:5E:6F";
export const RUUVI_BLE_DATA =
  "0201061BFF990405124148FBBE780064FFC003DCA93621128FEF2E0A68DC30";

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
