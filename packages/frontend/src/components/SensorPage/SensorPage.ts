import {
  KNOWN_SENSOR_TAGS,
  absoluteHumidity,
  dewPoint,
  suggestTag,
} from "@ruuvi-home/shared";
import type {
  ExtendedSensorReading,
  SensorReadingWithAge,
} from "../../types/index.js";
import { oneDecimal } from "../../utils/Format.js";

// One sensor's page: what it measures now, and, for the admin, its name
// and tags. Later sections (health, air quality) are added by `sections`.

// The latest reading as the server sends it: more than the cards show.
export type PageReading = SensorReadingWithAge &
  Partial<Pick<ExtendedSensorReading, "pressure" | "batteryVoltage" | "rssi">>;

export interface SensorPageModel {
  sensorMac: string;
  name: string | null; // the custom name, when it has one
  tags: string[];
  reading: PageReading | null;
  isAdmin: boolean;
  onRename: (name: string) => void;
  onTags: (tags: string[]) => void;
  // More sections, between the values and the admin's settings.
  sections?: HTMLElement[];
}

export const TAG_LABELS: Readonly<Record<string, string>> = {
  outdoor: "Outdoor",
  bedroom: "Bedroom",
  living: "Living room",
  kitchen: "Kitchen",
  bathroom: "Bathroom",
  sauna: "Sauna",
  fridge: "Fridge",
  freezer: "Freezer",
  heating: "Heating",
};

export const tagLabel = (tag: string): string => TAG_LABELS[tag] ?? tag;

export function section(title: string, ...children: Node[]): HTMLElement {
  const element = document.createElement("section");
  element.className = "detail-section";
  const heading = document.createElement("h2");
  heading.textContent = title;
  element.append(heading, ...children);
  return element;
}

export function rows(entries: [label: string, value: string][]): HTMLElement {
  const list = document.createElement("dl");
  list.className = "detail-rows";
  for (const [label, value] of entries) {
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    list.append(term, description);
  }
  return list;
}

export function note(text: string): HTMLElement {
  const paragraph = document.createElement("p");
  paragraph.className = "detail-note";
  paragraph.textContent = text;
  return paragraph;
}

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

// The latest reading, with what can be worked out from it.
export function readingRows(reading: PageReading): [string, string][] {
  const { temperature, humidity } = reading;
  const entries: [string, string][] = [
    ["Temperature", `${oneDecimal(temperature)} °C`],
  ];
  if (isNumber(humidity)) {
    entries.push(["Humidity", `${oneDecimal(humidity)} %`]);
    const dew = dewPoint(temperature, humidity);
    const absolute = absoluteHumidity(temperature, humidity);
    if (dew !== null) entries.push(["Dew point", `${oneDecimal(dew)} °C`]);
    if (absolute !== null) {
      entries.push(["Water in the air", `${oneDecimal(absolute)} g/m³`]);
    }
  }
  if (isNumber(reading.pressure)) {
    entries.push(["Pressure", `${oneDecimal(reading.pressure)} hPa`]);
  }
  if (isNumber(reading.co2)) entries.push(["CO₂", `${reading.co2} ppm`]);
  if (isNumber(reading.pm25)) {
    entries.push(["PM2.5", `${oneDecimal(reading.pm25)} µg/m³`]);
  }
  if (isNumber(reading.batteryVoltage)) {
    entries.push([
      "Battery",
      `${(reading.batteryVoltage / 1000).toFixed(2)} V`,
    ]);
  }
  return entries;
}

function nameForm(model: SensorPageModel): HTMLElement {
  const form = document.createElement("form");
  form.className = "detail-form";
  const input = document.createElement("input");
  input.className = "detail-input";
  input.name = "name";
  input.maxLength = 50;
  input.autocomplete = "off";
  input.value = model.name ?? "";
  input.placeholder = model.sensorMac.slice(-8).toUpperCase();
  input.setAttribute("aria-label", "Sensor name");
  const save = document.createElement("button");
  save.className = "detail-button";
  save.type = "submit";
  save.textContent = "Save";
  form.append(input, save);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (name !== (model.name ?? "")) model.onRename(name);
    input.blur();
  });
  return form;
}

function tagButtons(model: SensorPageModel): HTMLElement {
  const chips = document.createElement("div");
  chips.className = "detail-chips";
  const all = [...new Set([...KNOWN_SENSOR_TAGS, ...model.tags])];
  for (const tag of all) {
    const chosen = model.tags.includes(tag);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "detail-button";
    button.dataset.tag = tag;
    button.textContent = tagLabel(tag);
    button.setAttribute("aria-pressed", String(chosen));
    button.addEventListener("click", () =>
      model.onTags(
        chosen ? model.tags.filter((t) => t !== tag) : [...model.tags, tag],
      ),
    );
    chips.append(button);
  }
  return chips;
}

// "Named ulko: is it outdoors?" Only ever a question.
function tagSuggestion(model: SensorPageModel): HTMLElement | null {
  const tag = model.name ? suggestTag(model.name) : null;
  if (!tag || model.tags.includes(tag)) return null;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "detail-button";
  button.dataset.suggest = tag;
  button.textContent = `Tag as ${tagLabel(tag).toLowerCase()}`;
  button.addEventListener("click", () => model.onTags([...model.tags, tag]));
  const wrapper = note(`It is named “${model.name}”. `);
  wrapper.append(button);
  return wrapper;
}

export function sensorPageTitle(model: SensorPageModel): string {
  return model.name || model.sensorMac.slice(-8).toUpperCase();
}

export function renderSensorPage(model: SensorPageModel): HTMLElement {
  const page = document.createElement("div");
  page.className = "sensor-page";
  if (model.reading) {
    page.append(section("Now", rows(readingRows(model.reading))));
  }
  page.append(...(model.sections ?? []));
  if (model.isAdmin) {
    page.append(section("Name", nameForm(model)));
    const suggestion = tagSuggestion(model);
    page.append(
      section(
        "What it measures",
        tagButtons(model),
        ...(suggestion ? [suggestion] : []),
        note(
          "Tags tell the analysis what a sensor is. Comparing rooms with the weather starts once one sensor is tagged outdoor.",
        ),
      ),
    );
  } else if (model.tags.length > 0) {
    page.append(
      section("What it measures", note(model.tags.map(tagLabel).join(", "))),
    );
  }
  page.append(note(`Address ${model.sensorMac.toUpperCase()}`));
  return page;
}
