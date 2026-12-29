import type { HeatingReport, RoomHeat, Ventilation } from "@ruuvi-home/shared";
import { note, rows, section } from "../SensorPage/SensorPage.js";
import "./HeatingPage.css";

// What the readings say about heating: the weather the heating worked
// against, how each room follows it, and how the air changes. Opens from
// the header once a sensor is tagged outdoor.

export interface HeatingPageModel {
  // Undefined while the server works it out; null without an outdoor sensor.
  report: HeatingReport | null | undefined;
  nameOf: (sensorMac: string) => string;
  onOpenSensor: (sensorMac: string) => void;
}

const degrees = (value: number): string => `${value.toFixed(1)} °C`;

export function followsWords(follows: number | null): string {
  if (follows === null) {
    return "Too few days with different weather to tell how it follows the weather yet";
  }
  if (follows <= 0.1) return "Holds its temperature whatever the weather";
  if (follows <= 0.3) return "Follows the weather a little";
  return "Follows the weather: little heating, or the heat escapes";
}

// What there is to say about a room, a sentence each.
export function roomWords(room: RoomHeat): string[] {
  const words = [followsWords(room.follows)];
  if (room.coolsPerHour !== null) {
    const times = room.coolingStretches;
    words.push(
      `Lost about ${room.coolsPerHour.toFixed(1)} °C an hour, for a 20 °C difference to outdoors, the ${times === 1 ? "time" : `${times} times`} it cooled for hours this week`,
    );
  }
  if (room.dampHours > 0) {
    words.push(`${room.dampHours} h at 70 % humidity or more this week`);
  }
  if (room.coldCornerHours > 0) {
    words.push(
      `A cold corner would have been damp enough for mould for ${room.coldCornerHours} h this week`,
    );
  }
  return words;
}

// A room: its name and average, a bar for how much it follows the
// weather, and the sentences. A tap opens the sensor's page.
function roomRow(room: RoomHeat, model: HeatingPageModel): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "detail-button heating-room";
  button.dataset.room = room.sensorMac;
  if (room.coldCornerHours > 0) button.dataset.warn = "true";
  const head = document.createElement("span");
  head.className = "heating-room-head";
  const name = document.createElement("span");
  name.textContent = model.nameOf(room.sensorMac);
  const average = document.createElement("span");
  average.textContent = degrees(room.average);
  head.append(name, average);
  button.append(head);
  if (room.follows !== null) {
    const bar = document.createElement("span");
    bar.className = "heating-bar";
    bar.setAttribute("aria-hidden", "true");
    const fill = document.createElement("span");
    fill.className = "heating-bar-fill";
    const share = Math.round(Math.min(1, Math.max(0, room.follows)) * 100);
    fill.style.width = `${share}%`;
    bar.append(fill);
    button.append(bar);
  }
  for (const sentence of roomWords(room)) {
    const line = document.createElement("span");
    line.className = "heating-room-detail";
    line.textContent = sentence;
    button.append(line);
  }
  button.addEventListener("click", () => model.onOpenSensor(room.sensorMac));
  return button;
}

function ventilationWords(one: Ventilation): string {
  return one.airChanges === null
    ? "CO₂ has not fallen for long enough to tell yet"
    : `${one.airChanges.toFixed(1)} air changes an hour`;
}

export function renderHeatingPage(model: HeatingPageModel): HTMLElement {
  const page = document.createElement("div");
  page.className = "heating-page";
  const { report } = model;
  if (report === undefined) {
    page.append(note("Working it out from the last month of readings…"));
    return page;
  }
  if (report === null) {
    page.append(
      note(
        "Tag one sensor as outdoor on its page: the rooms are compared with the weather it measures.",
      ),
    );
    return page;
  }
  const { degreeDays } = report;
  page.append(
    section(
      "The weather",
      rows([
        [
          `Outdoors (${model.nameOf(report.outdoorMac)})`,
          report.outdoorNow === null
            ? "no readings"
            : degrees(report.outdoorNow),
        ],
        ["Degree days, 7 days", String(degreeDays.week)],
        [
          "Degree days, 30 days",
          degreeDays.days < 30
            ? `${degreeDays.month} (from ${degreeDays.days} days of readings)`
            : String(degreeDays.month),
        ],
      ]),
      note(
        "A degree day is one day one degree colder than 17 °C outdoors. Heating energy follows them: compare a bill with the degree days of its weeks.",
      ),
    ),
  );
  if (report.rooms.length > 0) {
    // The rooms that follow the weather most first: they lose the most.
    const sorted = [...report.rooms].sort(
      (a, b) => (b.follows ?? -1) - (a.follows ?? -1),
    );
    page.append(
      section(
        "The rooms",
        ...sorted.map((room) => roomRow(room, model)),
        note(
          "The bar is how far the room's temperature follows the outdoor temperature, day by day over a month: empty for a room the heating holds steady, full for one that goes with the weather. Cooling counts every stretch of three hours or more in which the room lost a degree or more: the heating turned down, a fire gone out, a window left open. The cold corner is an estimate for an outer corner or a window frame.",
        ),
      ),
    );
  }
  if (report.ventilation.length > 0) {
    page.append(
      section(
        "Ventilation",
        rows(
          report.ventilation.map((one): [string, string] => [
            model.nameOf(one.sensorMac),
            ventilationWords(one),
          ]),
        ),
        note(
          "From how fast CO₂ fell in the last day when the room emptied or was aired. Homes aim for about half an air change an hour.",
        ),
      ),
    );
  }
  return page;
}
