#!/usr/bin/env node
// A made-up home for development: publishes Ruuvi Gateway messages over
// MQTT, as a real gateway would, for a handful of sensors with a past
// (default 3 days) and then live. It has what the dashboard's analysis
// looks for: an outdoor sensor, a sauna, a fridge, a Ruuvi Air with CO2 and
// particles, a sensor with a low battery, one the gateway barely hears, one
// that was not heard for some hours and one that has gone silent.
//
//   MQTT_URL=mqtt://localhost:1883 MQTT_USER=gateway MQTT_PASS=... \
//     node scripts/simulate-home.mjs [--days 3] [--step 60] [--no-live]
//
// Never point it at a real install: it would add its sensors to your data.
// The gateway accepts readings up to 14 days old, so --days stops at 13.
import mqtt from "mqtt";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : Number(args[at + 1]);
};
const DAYS = Math.min(option("days", 3), 13);
const STEP = option("step", 60); // seconds between readings in the past
const LIVE = !args.includes("--no-live");
const LIVE_STEP = 5;
const GATEWAY = "A1:B2:C3:D4:E5:F6";
const DAY = 86_400;

// A repeatable "random": the same home on every run.
const noise = (seed, t) => {
  const x = Math.sin(seed * 12.9898 + t * 0.000731) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};
const hourOf = (t) => ((t % DAY) + DAY) % DAY / 3600; // UTC, good enough
const bump = (hour, centre, width) =>
  Math.exp(-((((hour - centre + 36) % 24) - 12) ** 2) / (2 * width ** 2));

const outdoorTemperature = (t) =>
  -6 + 5 * Math.sin(((hourOf(t) - 9) / 24) * 2 * Math.PI) +
  4 * Math.sin((t / (5 * DAY)) * 2 * Math.PI) + noise(1, t) * 0.4;

// Indoors follows the heating, which lags a little behind the cold.
const indoor = (base, t, seed) =>
  base + (outdoorTemperature(t - 3 * 3600) + 6) * 0.06 + noise(seed, t) * 0.15;

const SENSORS = [
  {
    mac: "C1:00:00:00:00:01", // outdoors
    values: (t) => ({ temperature: outdoorTemperature(t), humidity: 86 + noise(2, t) * 4 }),
  },
  {
    mac: "C1:00:00:00:00:02", // living room; a window is opened each morning
    values: (t) => ({
      temperature: indoor(21.6, t, 3) - 2.5 * bump(hourOf(t), 6.2, 0.15),
      humidity: 33 + noise(4, t) * 1.5 - 4 * bump(hourOf(t), 6.2, 0.2),
    }),
  },
  {
    mac: "C1:00:00:00:00:03", // bedroom: humid at night; not heard for a while yesterday
    quiet: [20, 16],
    values: (t) => ({
      temperature: indoor(19.8, t, 5),
      humidity: 38 + 9 * bump(hourOf(t), 2, 3) + noise(6, t),
    }),
  },
  {
    mac: "C1:00:00:00:00:04", // sauna, heated on some evenings
    values: (t) => {
      const heated = Math.floor(t / DAY) % 3 === 0 ? bump(hourOf(t), 17.5, 0.6) : 0;
      return { temperature: indoor(21, t, 7) + 52 * heated, humidity: 30 + 25 * heated };
    },
  },
  {
    mac: "C1:00:00:00:00:05", // fridge; its battery is running out
    battery: 2180,
    values: (t) => ({
      temperature: 4.5 + 1.2 * Math.sin((t / 2400) * 2 * Math.PI) + noise(8, t) * 0.2,
      humidity: 55 + noise(9, t) * 5,
    }),
  },
  {
    mac: "C1:00:00:00:00:06", // storage room, far from the gateway
    rssi: -93,
    heard: 0.3,
    values: (t) => ({ temperature: indoor(12, t, 10), humidity: 60 + noise(11, t) * 2 }),
  },
  {
    mac: "C1:00:00:00:00:08", // garage; went silent five hours ago
    quiet: [5, 0],
    values: (t) => ({ temperature: indoor(8, t, 16), humidity: 70 + noise(17, t) * 2 }),
  },
  {
    mac: "C1:00:00:00:00:07", // Ruuvi Air in the living room
    air: true,
    values: (t) => {
      const hour = hourOf(t);
      const people = bump(hour, 19, 2.5) + 0.5 * bump(hour, 6.5, 1);
      const cooking = bump(hour, 16.5, 0.25);
      return {
        temperature: indoor(21.9, t, 12),
        humidity: 34 + noise(13, t),
        co2: 440 + 950 * people + noise(14, t) * 15,
        pm25: 2 + 38 * cooking + Math.abs(noise(15, t)),
        voc: 90 + 160 * cooking,
        nox: 1,
        light: 300 * bump(hour, 11, 3),
      };
    },
  },
];

const hex = (buffer) => buffer.toString("hex").toUpperCase();
const macBytes = (mac) => Buffer.from(mac.replaceAll(":", ""), "hex");

function climate(buffer, { temperature, humidity }) {
  buffer.writeInt16BE(Math.round(temperature * 200), 1);
  buffer.writeUInt16BE(Math.round(humidity * 400), 3);
  buffer.writeUInt16BE(100_500 - 50_000, 5); // 1005 hPa
}

// RuuviTag, data format 5.
function tagAdvert(sensor, values, sequence) {
  const b = Buffer.alloc(24);
  b.writeUInt8(5, 0);
  climate(b, values);
  b.writeInt16BE(12, 7);
  b.writeInt16BE(-20, 9);
  b.writeInt16BE(1016, 11);
  b.writeUInt16BE((((sensor.battery ?? 2950) - 1600) << 5) | 22, 13); // +4 dBm
  b.writeUInt8(3, 15);
  b.writeUInt16BE(sequence % 0xffff, 16);
  macBytes(sensor.mac).copy(b, 18);
  return `0201061BFF9904${hex(b)}`;
}

// Ruuvi Air, data format E1.
function airAdvert(sensor, values, sequence) {
  const b = Buffer.alloc(40, 0xff);
  b.writeUInt8(0xe1, 0);
  climate(b, values);
  b.writeUInt16BE(Math.round(values.pm25 * 8), 7);
  b.writeUInt16BE(Math.round(values.pm25 * 10), 9);
  b.writeUInt16BE(Math.round(values.pm25 * 11), 11);
  b.writeUInt16BE(Math.round(values.pm25 * 12), 13);
  b.writeUInt16BE(Math.round(values.co2), 15);
  const voc = Math.round(values.voc);
  const nox = Math.round(values.nox);
  b.writeUInt8(voc >> 1, 17);
  b.writeUInt8(nox >> 1, 18);
  b.writeUIntBE(Math.round(values.light * 100), 19, 3);
  b.writeUIntBE(sequence % 0xffffff, 25, 3);
  b.writeUInt8(((voc & 1) << 6) | ((nox & 1) << 7), 28);
  macBytes(sensor.mac).copy(b, 34);
  return `2BFF9904${hex(b)}`;
}

const client = await mqtt.connectAsync(process.env.MQTT_URL ?? "mqtt://localhost:1883", {
  username: process.env.MQTT_USER ?? "gateway",
  password: process.env.MQTT_PASS,
  clientId: "simulated-gateway",
  clean: true,
});

const STARTED = Math.floor(Date.now() / 1000);
const sequences = new Map();
async function publish(sensor, t) {
  const sequence = (sequences.get(sensor.mac) ?? 0) + 1;
  sequences.set(sensor.mac, sequence);
  if (sensor.heard && (noise(20, sequence * 1000) + 1) / 2 > sensor.heard) return;
  // `quiet`: not heard between these hours before the start of the run;
  // until 0 means never again.
  const hoursAgo = (STARTED - t) / 3600;
  const [from, until] = sensor.quiet ?? [0, 0];
  if (sensor.quiet && hoursAgo <= from && (until === 0 || hoursAgo > until)) return;
  const values = sensor.values(t);
  const data = sensor.air
    ? airAdvert(sensor, values, sequence)
    : tagAdvert(sensor, values, sequence);
  const rssi = Math.round((sensor.rssi ?? -62) + noise(21, t) * 3);
  await client.publishAsync(
    `ruuvi/${GATEWAY}/${sensor.mac}`,
    JSON.stringify({ gw_mac: GATEWAY, rssi, aoa: [], gwts: t, ts: t, data, coords: "" }),
    { qos: 1 },
  );
}

const now = () => Math.floor(Date.now() / 1000);
const start = now() - DAYS * DAY;
let sent = 0;
for (let t = start; t < now(); t += STEP) {
  await Promise.all(SENSORS.map((sensor) => publish(sensor, t)));
  if (++sent % 500 === 0) {
    process.stdout.write(`\r${Math.round(((t - start) / (DAYS * DAY)) * 100)} % of the past`);
  }
}
console.log(`\nPublished ${DAYS} days for ${SENSORS.length} sensors.`);
if (LIVE) {
  console.log("Now live; Ctrl-C stops.");
  setInterval(() => SENSORS.forEach((sensor) => void publish(sensor, now())), LIVE_STEP * 1000);
} else {
  await client.endAsync();
}
