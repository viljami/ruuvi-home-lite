// Decodes the payload of a Ruuvi BLE advertisement: the bytes after the
// manufacturer id 0x0499, starting with the data format byte. Layouts,
// scaling and "not available" codes follow docs.ruuvi.com
// (communication/bluetooth-advertisements) and Ruuvi's reference
// implementation, ruuvi.endpoints.c.
//
//   3   RAWv1, old RuuviTag firmware            14 bytes
//   5   RAWv2, RuuviTag                         24 bytes
//   6   Ruuvi Air, legacy advertisement         20 bytes
//   E1  Ruuvi Air, extended advertisement       40 bytes
//
// Values a sensor marks as not available come out as null.

export type RuuviDataFormat = 3 | 5 | 6 | 0xe1;

export interface RuuviData {
  dataFormat: RuuviDataFormat;
  temperature: number | null; // °C
  humidity: number | null; // %RH
  pressure: number | null; // hPa
  // The advertised MAC, as lowercase hex: 6 bytes, or the lowest 3 bytes
  // in format 6; null when the format has none or marks it invalid.
  mac: string | null;
  batteryVoltage: number | null; // mV
  txPower: number | null; // dBm
  movementCounter: number | null;
  measurementSequence: number | null;
  accelerationX: number | null; // mG
  accelerationY: number | null;
  accelerationZ: number | null;
  pm1: number | null; // µg/m³
  pm25: number | null;
  pm4: number | null;
  pm10: number | null;
  co2: number | null; // ppm
  vocIndex: number | null; // Sensirion VOC index, 100 = average
  noxIndex: number | null; // Sensirion NOx index, 1 = baseline
  luminosity: number | null; // lux
  calibrating: boolean | null; // air sensors still calibrating
}

const NO_DATA = {
  mac: null,
  batteryVoltage: null,
  txPower: null,
  movementCounter: null,
  measurementSequence: null,
  accelerationX: null,
  accelerationY: null,
  accelerationZ: null,
  pm1: null,
  pm25: null,
  pm4: null,
  pm10: null,
  co2: null,
  vocIndex: null,
  noxIndex: null,
  luminosity: null,
  calibrating: null,
} as const;

const round = (value: number, decimals: number) =>
  Number(value.toFixed(decimals));

// Big-endian readers that return null for the format's invalid code.
const i16 = (b: Buffer, at: number) => {
  const value = b.readInt16BE(at);
  return value === -0x8000 ? null : value;
};
const u16 = (b: Buffer, at: number) => {
  const value = b.readUInt16BE(at);
  return value === 0xffff ? null : value;
};
const u24 = (b: Buffer, at: number) => {
  const value = b.readUIntBE(at, 3);
  return value === 0xffffff ? null : value;
};
const scaled = (value: number | null, divisor: number, decimals: number) =>
  value === null ? null : round(value / divisor, decimals);

// The shared fields of formats 5, 6 and E1, at offsets 1 to 6.
const climate = (b: Buffer) => {
  const pressure = u16(b, 5);
  return {
    temperature: scaled(i16(b, 1), 200, 3),
    humidity: scaled(u16(b, 3), 400, 4),
    pressure: pressure === null ? null : round((pressure + 50000) / 100, 2),
  };
};

// VOC and NOx indices: 9 bits, the high 8 in their byte and the lowest in
// flag bit 6 (VOC) or 7 (NOx). All ones means not available.
const index9 = (b: Buffer, at: number, flags: number, bit: number) => {
  const value = (b.readUInt8(at) << 1) | ((flags >> bit) & 1);
  return value === 0x1ff ? null : value;
};

const macHex = (b: Buffer, from: number, to: number) => {
  const bytes = b.subarray(from, to);
  return bytes.every((x) => x === 0xff) ? null : bytes.toString("hex");
};

function decode3(b: Buffer): RuuviData {
  const humidity = b.readUInt8(1);
  const whole = b.readUInt8(2);
  const fraction = b.readUInt8(3);
  const pressure = b.readUInt16BE(4);
  const invalid = (...bytes: number[]) => bytes.every((x) => x === 0xff);
  // Sign and magnitude: bit 7 is the sign, then whole degrees, then
  // hundredths in the next byte.
  const magnitude = (whole & 0x7f) + fraction / 100;
  return {
    ...NO_DATA,
    dataFormat: 3,
    humidity: humidity === 0xff ? null : humidity / 2,
    temperature: invalid(whole, fraction)
      ? null
      : round(whole & 0x80 ? -magnitude : magnitude, 2),
    pressure: pressure === 0xffff ? null : round((pressure + 50000) / 100, 2),
    accelerationX: b.readInt16BE(6),
    accelerationY: b.readInt16BE(8),
    accelerationZ: b.readInt16BE(10),
    batteryVoltage: u16(b, 12),
  };
}

function decode5(b: Buffer): RuuviData {
  const power = b.readUInt16BE(13);
  const battery = power >> 5;
  const tx = power & 0x1f;
  const movement = b.readUInt8(15);
  return {
    ...NO_DATA,
    dataFormat: 5,
    ...climate(b),
    accelerationX: i16(b, 7),
    accelerationY: i16(b, 9),
    accelerationZ: i16(b, 11),
    batteryVoltage: battery === 0x7ff ? null : battery + 1600,
    txPower: tx === 0x1f ? null : -40 + tx * 2,
    movementCounter: movement === 0xff ? null : movement,
    measurementSequence: u16(b, 16),
    mac: macHex(b, 18, 24),
  };
}

// Format 6 sends luminosity as an 8-bit logarithmic code.
const LUMINOSITY_6_RATIO = 254 / Math.log(65536);

function decode6(b: Buffer): RuuviData {
  const flags = b.readUInt8(16);
  const light = b.readUInt8(13);
  return {
    ...NO_DATA,
    dataFormat: 6,
    ...climate(b),
    pm25: scaled(u16(b, 7), 10, 1),
    co2: u16(b, 9),
    vocIndex: index9(b, 11, flags, 6),
    noxIndex: index9(b, 12, flags, 7),
    luminosity:
      light === 0xff
        ? null
        : round(Math.exp(light / LUMINOSITY_6_RATIO) - 1, 2),
    measurementSequence: b.readUInt8(15),
    calibrating: (flags & 1) === 1,
    mac: macHex(b, 17, 20),
  };
}

function decodeE1(b: Buffer): RuuviData {
  const flags = b.readUInt8(28);
  return {
    ...NO_DATA,
    dataFormat: 0xe1,
    ...climate(b),
    pm1: scaled(u16(b, 7), 10, 1),
    pm25: scaled(u16(b, 9), 10, 1),
    pm4: scaled(u16(b, 11), 10, 1),
    pm10: scaled(u16(b, 13), 10, 1),
    co2: u16(b, 15),
    vocIndex: index9(b, 17, flags, 6),
    noxIndex: index9(b, 18, flags, 7),
    luminosity: scaled(u24(b, 19), 100, 2),
    measurementSequence: u24(b, 25),
    calibrating: (flags & 1) === 1,
    mac: macHex(b, 34, 40),
  };
}

const DECODERS: Record<
  number,
  { length: number; decode: (b: Buffer) => RuuviData }
> = {
  3: { length: 14, decode: decode3 },
  5: { length: 24, decode: decode5 },
  6: { length: 20, decode: decode6 },
  0xe1: { length: 40, decode: decodeE1 },
};

// The payload as hex (format byte first). Extra bytes after the format's
// length are ignored; a shorter payload or an unknown format gives null.
export function decodeRuuvi(payloadHex: string): RuuviData | null {
  if (!/^([0-9A-Fa-f]{2})+$/.test(payloadHex)) {
    return null;
  }
  const bytes = Buffer.from(payloadHex, "hex");
  const decoder = DECODERS[bytes.readUInt8(0)];
  if (!decoder || bytes.length < decoder.length) {
    return null;
  }
  return decoder.decode(bytes.subarray(0, decoder.length));
}
