import { describe, expect, it } from "vitest";
import {
  ALERT_QUIET_SECONDS,
  eventAlerts,
  freshAlerts,
  healthAlerts,
  type HealthReport,
  type HomeEvent,
} from "@ruuvi-home/shared";

const NOW = 1_000_000;
const names = new Map([["c1:00:00:00:00:02", "Sauna"]]);
const event = (over: Partial<HomeEvent> = {}): HomeEvent => ({
  id: "climate-c10000000002-100",
  kind: "climate",
  sensorMac: "c1:00:00:00:00:02",
  start: NOW - 1800,
  end: NOW - 600,
  score: 5,
  values: [{ name: "temperature", value: 72.9, usual: 21.4 }],
  status: "open",
  ...over,
});

describe("eventAlerts", () => {
  it("tells about a new event with the sensor's name and the values", () => {
    expect(eventAlerts([event()], names, NOW)).toEqual([
      {
        key: "event:climate-c10000000002-100",
        title: "Sauna: temperature unusually high",
        body: "72.9 °C, usually about 21.4 °C",
        link: "#/event/climate-c10000000002-100",
      },
    ]);
  });

  it("uses the address of a sensor without a name", () => {
    const [alert] = eventAlerts([event()], new Map(), NOW);
    expect(alert?.title).toBe("c1:00:00:00:00:02: temperature unusually high");
  });

  it.each([
    ["found in the past", event({ end: NOW - 2 * 3600 })],
    ["resolved already", event({ status: "resolved" })],
  ])("says nothing about an event %s", (_name, old) => {
    expect(eventAlerts([old], names, NOW)).toEqual([]);
  });
});

const report = (over: Partial<HealthReport> = {}): HealthReport => ({
  generatedAt: NOW,
  gatewaySilentSince: null,
  sensors: [
    {
      sensorMac: "c1:00:00:00:00:02",
      lastSeen: NOW,
      temperature: 21,
      batteryVoltage: 2300,
      rssi: -70,
      received: 0.9,
      issues: [
        { kind: "battery-low", title: "Battery low", advice: "Replace it." },
      ],
    },
    {
      sensorMac: "c1:00:00:00:00:03",
      lastSeen: NOW,
      temperature: 21,
      batteryVoltage: 2900,
      rssi: -70,
      received: 0.9,
      issues: [],
    },
  ],
  ...over,
});

describe("healthAlerts", () => {
  it("tells about each thing wrong with a sensor", () => {
    expect(healthAlerts(report(), names)).toEqual([
      {
        key: "health:c1:00:00:00:00:02:battery-low",
        title: "Sauna: Battery low",
        body: "Replace it.",
        link: "#/sensor/c1:00:00:00:00:02",
      },
    ]);
  });

  it("blames the gateway once when every sensor is silent", () => {
    const silent = report({ gatewaySilentSince: NOW - 3600 });
    const alerts = healthAlerts(silent, names);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      key: "health:gateway",
      link: "#/health",
    });
  });
});

describe("freshAlerts", () => {
  const alert = { key: "a", title: "A", body: "", link: "#/health" };

  it("lets an alert through once", () => {
    const first = freshAlerts([alert], {}, NOW);
    expect(first.fresh).toEqual([alert]);
    expect(freshAlerts([alert], first.sent, NOW + 60).fresh).toEqual([]);
  });

  it("stays quiet while the same thing comes and goes", () => {
    const { sent } = freshAlerts([alert], {}, NOW);
    const gone = freshAlerts([], sent, NOW + 600);
    expect(freshAlerts([alert], gone.sent, NOW + 1200).fresh).toEqual([]);
  });

  it("tells again after a quiet day", () => {
    const { sent } = freshAlerts([alert], {}, NOW);
    const later = NOW + ALERT_QUIET_SECONDS + 1;
    const gone = freshAlerts([], sent, later);
    expect(gone.sent).toEqual({});
    expect(freshAlerts([alert], gone.sent, later).fresh).toEqual([alert]);
  });

  it("does not tell again about what has stayed wrong for days", () => {
    const { sent } = freshAlerts([alert], {}, NOW);
    const later = freshAlerts([alert], sent, NOW + 3 * ALERT_QUIET_SECONDS);
    expect(later.fresh).toEqual([]);
    expect(later.sent).toEqual({ a: NOW + 3 * ALERT_QUIET_SECONDS });
  });
});
