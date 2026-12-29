import {
  EVENT_VALUES,
  eventTitle,
  eventValueWords,
  roughDuration,
  type HomeEvent,
} from "@ruuvi-home/shared";
import { note, rows, section } from "../SensorPage/SensorPage.js";
import "./EventPage.css";

// The home's events: a row for lists (a sensor's page, the page of all
// events) and the page of one event.

// Events of the last days that nobody has resolved: worth a button.
export const RECENT_SECONDS = 7 * 86_400;

export function openEventCount(
  events: readonly HomeEvent[],
  now: number,
): number {
  return events.filter(
    (event) => event.status === "open" && event.start >= now - RECENT_SECONDS,
  ).length;
}

// "Tue 24 Dec, 15:30", in the viewer's own time.
export function eventWhen(event: HomeEvent): string {
  const start = new Date(event.start * 1000);
  const day = start.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const time = start.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${day}, ${time}`;
}

export const eventLength = (event: HomeEvent): string =>
  roughDuration(Math.max(600, event.end - event.start));

export interface EventRowOptions {
  nameOf: (sensorMac: string) => string;
  onOpen: (id: string) => void;
  // Leave the sensor's name out, on that sensor's own page.
  withoutSensor?: boolean;
}

export function eventRow(
  event: HomeEvent,
  options: EventRowOptions,
): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "detail-button event-row";
  button.dataset.event = event.id;
  button.dataset.status = event.status;
  const title = document.createElement("span");
  title.textContent = options.withoutSensor
    ? eventTitle(event)
    : `${options.nameOf(event.sensorMac)}: ${eventTitle(event)}`;
  const detail = document.createElement("span");
  detail.className = "event-row-detail";
  detail.textContent = [
    eventWhen(event),
    `for ${eventLength(event)}`,
    ...(event.status === "resolved"
      ? [event.expected ? "expected" : "resolved"]
      : []),
  ].join(" · ");
  button.append(title, detail);
  button.addEventListener("click", () => options.onOpen(event.id));
  return button;
}

// The newest events of one sensor, for its page. Null when it has none.
export function eventsSection(
  events: readonly HomeEvent[],
  sensorMac: string,
  options: EventRowOptions,
  limit = 5,
): HTMLElement | null {
  const own = events
    .filter((event) => event.sensorMac === sensorMac)
    .slice(-limit)
    .reverse();
  if (own.length === 0) return null;
  return section(
    "Unusual lately",
    ...own.map((event) => eventRow(event, { ...options, withoutSensor: true })),
  );
}

// Every event, the newest first.
export function renderEventsPage(
  events: readonly HomeEvent[],
  options: EventRowOptions,
): HTMLElement {
  const page = document.createElement("div");
  page.className = "events-page";
  if (events.length === 0) {
    page.append(
      note(
        "Nothing unusual so far. The app learns what is usual for each sensor and lists here what is not.",
      ),
    );
    return page;
  }
  const open = events.filter((event) => event.status === "open").reverse();
  const resolved = events
    .filter((event) => event.status === "resolved")
    .reverse();
  if (open.length > 0) {
    page.append(
      section("Open", ...open.map((event) => eventRow(event, options))),
    );
  }
  if (resolved.length > 0) {
    page.append(
      section("Resolved", ...resolved.map((event) => eventRow(event, options))),
    );
  }
  return page;
}

export interface EventPageModel {
  event: HomeEvent;
  sensorName: string;
  onOpenSensor: (sensorMac: string) => void;
  // More sections, under what was measured.
  sections?: HTMLElement[];
}

export function eventRows(event: HomeEvent): [string, string][] {
  return [
    ["Began", eventWhen(event)],
    ["Lasted", eventLength(event)],
    ...event.values.map((value): [string, string] => [
      EVENT_VALUES[value.name]?.label ?? value.name,
      eventValueWords(value),
    ]),
  ];
}

export function renderEventPage(model: EventPageModel): HTMLElement {
  const { event } = model;
  const page = document.createElement("div");
  page.className = "event-page";
  const sensor = document.createElement("button");
  sensor.type = "button";
  sensor.className = "detail-button event-sensor";
  sensor.textContent = `${model.sensorName} ›`;
  sensor.addEventListener("click", () => model.onOpenSensor(event.sensorMac));
  page.append(
    section(
      "What was measured",
      rows(eventRows(event)),
      sensor,
      note(
        "The app learns what is usual for this sensor and marks what is not. Usual here is the average of the day before.",
      ),
    ),
    ...(model.sections ?? []),
  );
  return page;
}
