import { describe, expect, it, vi } from "vitest";
import type { HomeEvent } from "@ruuvi-home/shared";
import {
  eventRows,
  eventsSection,
  openEventCount,
  renderEventPage,
  renderEventsPage,
} from "../src/components/EventPage/EventPage.js";

const NOW = 2_000_000;
const event = (changes: Partial<HomeEvent> = {}): HomeEvent => ({
  id: "e1",
  kind: "climate",
  sensorMac: "aa",
  start: NOW - 7200,
  end: NOW - 3600,
  score: 3,
  status: "open",
  values: [{ name: "temperature", value: 72.9, usual: 21.4 }],
  ...changes,
});
const options = (onOpen = vi.fn()) => ({
  nameOf: (mac: string) => `Sensor ${mac}`,
  onOpen,
});

describe("events", () => {
  it.each([
    [[event()], 1],
    [[event({ status: "resolved" })], 0],
    [[event({ start: NOW - 8 * 86_400 })], 0],
    [[event(), event({ id: "e2" })], 2],
  ])("counts the open ones of the last week", (events, count) => {
    expect(openEventCount(events, NOW)).toBe(count);
  });

  it("lists a sensor's newest events first, and opens one on a tap", () => {
    const onOpen = vi.fn();
    const section = eventsSection(
      [
        event(),
        event({ id: "e2", start: NOW - 600 }),
        event({ id: "e3", sensorMac: "bb" }),
      ],
      "aa",
      options(onOpen),
    )!;
    const rows = [...section.querySelectorAll<HTMLElement>(".event-row")];
    expect(rows.map((row) => row.dataset.event)).toEqual(["e2", "e1"]);
    expect(rows[0]!.textContent).toContain("Temperature unusually high");
    expect(rows[0]!.textContent).not.toContain("Sensor aa");
    rows[1]!.click();
    expect(onOpen).toHaveBeenCalledWith("e1");
  });

  it("has no section for a sensor without events", () => {
    expect(eventsSection([event()], "bb", options())).toBeNull();
  });

  it("lists all events, open ones first, with the sensor's name", () => {
    const page = renderEventsPage(
      [event({ id: "old", status: "resolved" }), event()],
      options(),
    );
    expect(
      [...page.querySelectorAll("h2")].map((heading) => heading.textContent),
    ).toEqual(["Open", "Resolved"]);
    expect(page.querySelector(".event-row")!.textContent).toContain(
      "Sensor aa: Temperature unusually high",
    );
    expect(renderEventsPage([], options()).textContent).toContain(
      "Nothing unusual",
    );
  });

  it("shows one event: when, how long, and each value against usual", () => {
    const rows = eventRows(event());
    expect(rows.map(([label]) => label)).toEqual([
      "Began",
      "Lasted",
      "Temperature",
    ]);
    expect(rows[1]![1]).toBe("1 h");
    expect(rows[2]![1]).toBe("72.9 °C, usually about 21.4 °C");
    const onOpenSensor = vi.fn();
    const page = renderEventPage({
      event: event(),
      sensorName: "Sauna",
      onOpenSensor,
    });
    page.querySelector<HTMLElement>(".event-sensor")!.click();
    expect(onOpenSensor).toHaveBeenCalledWith("aa");
  });
});
