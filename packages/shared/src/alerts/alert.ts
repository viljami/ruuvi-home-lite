import type { HealthReport } from "../health/sensor-health.js";
import {
  eventTitle,
  eventValueWords,
  mainValue,
  type HomeEvent,
} from "../home-events/home-event.js";

// What is worth telling the people of the home about, in a form a browser
// notification and an email can both carry. Pure: the dashboard and the
// backend decide the same way what is new.

export interface Alert {
  // The same thing wrong has the same key.
  key: string;
  title: string;
  body: string;
  // Where in the dashboard it is shown, as the part after the address.
  link: string;
}

// An event that ended longer ago than this was found in the past (a new
// detector looks back a month) and is no news.
export const ALERT_FRESH_SECONDS = 3600;
// The same thing is told once, and again only after it has been gone, or
// was last told, this long ago.
export const ALERT_QUIET_SECONDS = 86_400;

type Names = ReadonlyMap<string, string>;

const lowerFirst = (text: string): string =>
  text.charAt(0).toLowerCase() + text.slice(1);

export function eventAlerts(
  events: readonly HomeEvent[],
  names: Names,
  now: number,
): Alert[] {
  return events
    .filter(
      (event) =>
        event.status === "open" && now - event.end <= ALERT_FRESH_SECONDS,
    )
    .map((event) => {
      const main = mainValue(event);
      const name = names.get(event.sensorMac) ?? event.sensorMac;
      const title = eventTitle(event);
      return {
        key: `event:${event.id}`,
        title: `${name}: ${event.label ? title : lowerFirst(title)}`,
        body: main ? eventValueWords(main) : "",
        link: `#/event/${event.id}`,
      };
    });
}

export function healthAlerts(report: HealthReport, names: Names): Alert[] {
  if (report.gatewaySilentSince !== null) {
    return [
      {
        key: "health:gateway",
        title: "No sensor is heard",
        body: "Every sensor fell silent together, so check the Ruuvi Gateway: its power, its network and its place.",
        link: "#/health",
      },
    ];
  }
  return report.sensors.flatMap((sensor) =>
    sensor.issues.map((issue) => ({
      key: `health:${sensor.sensorMac}:${issue.kind}`,
      title: `${names.get(sensor.sensorMac) ?? sensor.sensorMac}: ${issue.title}`,
      body: issue.advice,
      link: `#/sensor/${sensor.sensorMac}`,
    })),
  );
}

// Which of the current alerts have not been told yet. `sent` remembers when
// each key was last current: a problem that stays for weeks is told once,
// and so is one that comes and goes within a day.
export function freshAlerts(
  current: readonly Alert[],
  sent: Readonly<Record<string, number>>,
  now: number,
): { fresh: Alert[]; sent: Record<string, number> } {
  const next: Record<string, number> = {};
  for (const [key, time] of Object.entries(sent)) {
    if (now - time <= ALERT_QUIET_SECONDS) next[key] = time;
  }
  const fresh = current.filter((alert) => !(alert.key in sent));
  for (const alert of current) next[alert.key] = now;
  return { fresh, sent: next };
}
