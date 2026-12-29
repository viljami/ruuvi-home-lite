import {
  roughDuration,
  signalWords,
  type HealthIssue,
  type HealthReport,
  type SensorHealth,
} from "@ruuvi-home/shared";
import { note, rows, section } from "../SensorPage/SensorPage.js";
import "./HealthPage.css";

// What may be wrong with the sensors and the gateway: a section for one
// sensor's page, and a page of its own that lists every problem and how
// well the gateway hears each sensor.

// Sensors with something wrong, plus one for a silent gateway.
export function problemCount(report: HealthReport | null): number {
  if (!report) return 0;
  return (
    report.sensors.filter((sensor) => sensor.issues.length > 0).length +
    (report.gatewaySilentSince === null ? 0 : 1)
  );
}

function issueElement(issue: HealthIssue): HTMLElement {
  const element = document.createElement("div");
  element.className = "health-issue";
  element.dataset.kind = issue.kind;
  const title = document.createElement("strong");
  title.textContent = issue.title;
  const advice = document.createElement("span");
  advice.textContent = issue.advice;
  element.append(title, advice);
  return element;
}

const ago = (seconds: number): string =>
  seconds < 90 ? "just now" : `${roughDuration(seconds)} ago`;

export function healthRows(
  sensor: SensorHealth,
  now: number,
): [string, string][] {
  const entries: [string, string][] = [
    ["Last heard", ago(now - sensor.lastSeen)],
  ];
  if (sensor.batteryVoltage !== null) {
    entries.push(["Battery", `${(sensor.batteryVoltage / 1000).toFixed(2)} V`]);
  }
  if (sensor.rssi !== null) {
    entries.push([
      "Signal",
      `${signalWords(sensor.rssi)} (${sensor.rssi} dBm)`,
    ]);
  }
  if (sensor.received !== null) {
    entries.push(["Readings heard", `${Math.round(sensor.received * 100)} %`]);
  }
  return entries;
}

// The health section of a sensor's page.
export function healthSection(sensor: SensorHealth, now: number): HTMLElement {
  return section(
    "Health",
    ...sensor.issues.map(issueElement),
    rows(healthRows(sensor, now)),
  );
}

export interface HealthPageModel {
  report: HealthReport;
  // Display name of a sensor.
  nameOf: (sensorMac: string) => string;
  onOpenSensor: (sensorMac: string) => void;
  // While an update is giving older readings new values.
  historyUpdatePercent?: number | undefined;
  now: number;
}

function sensorButton(
  model: HealthPageModel,
  sensor: SensorHealth,
  detail: string,
): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "detail-button health-row";
  button.dataset.sensor = sensor.sensorMac;
  const name = document.createElement("span");
  name.className = "health-row-name";
  name.textContent = model.nameOf(sensor.sensorMac);
  const text = document.createElement("span");
  text.className = "health-row-detail";
  text.textContent = detail;
  button.append(name, text);
  button.addEventListener("click", () => model.onOpenSensor(sensor.sensorMac));
  return button;
}

// Weakest first: the sensors to move, or to move the gateway towards.
export function byReception(sensors: readonly SensorHealth[]): SensorHealth[] {
  return sensors
    .filter((sensor) => sensor.rssi !== null)
    .sort((a, b) => a.rssi! - b.rssi!);
}

export function renderHealthPage(model: HealthPageModel): HTMLElement {
  const page = document.createElement("div");
  const { report } = model;
  if (report.gatewaySilentSince !== null) {
    page.append(
      section(
        "Gateway",
        issueElement({
          kind: "silent",
          title: `No readings from any sensor for ${roughDuration(model.now - report.gatewaySilentSince)}`,
          advice:
            "The sensors stopped together, so look at the Ruuvi Gateway: its power, its network and its MQTT settings.",
        }),
      ),
    );
  }
  const troubled = report.sensors.filter((sensor) => sensor.issues.length > 0);
  page.append(
    section(
      "Needs attention",
      ...(troubled.length > 0
        ? troubled.map((sensor) =>
            sensorButton(
              model,
              sensor,
              sensor.issues.map((issue) => issue.title).join(". "),
            ),
          )
        : [note("Nothing. Every sensor is heard and its battery is fine.")]),
    ),
  );
  const heard = byReception(report.sensors);
  if (heard.length > 0) {
    page.append(
      section(
        "Reception, weakest first",
        ...heard.map((sensor) =>
          sensorButton(
            model,
            sensor,
            `${signalWords(sensor.rssi!)}, ${sensor.rssi} dBm` +
              (sensor.received === null
                ? ""
                : `, ${Math.round(sensor.received * 100)} % heard`),
          ),
        ),
        note(
          "A weak signal means lost readings. Moving the gateway towards the weakest sensors, or away from metal and thick walls, helps most.",
        ),
      ),
    );
  }
  if (model.historyUpdatePercent !== undefined) {
    page.append(
      note(
        `Older readings are being updated after an upgrade: ${model.historyUpdatePercent} % done. History stays in place meanwhile.`,
      ),
    );
  }
  return page;
}
