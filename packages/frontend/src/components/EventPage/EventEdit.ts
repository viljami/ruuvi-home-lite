import {
  EVENT_CAUSES,
  MAX_LABEL_LENGTH,
  MAX_NOTE_LENGTH,
  causeWords,
  eventTitle,
  type EventStatus,
  type HomeEvent,
} from "@ruuvi-home/shared";
import { note, rows, section } from "../SensorPage/SensorPage.js";

// What the people of the home say an event was. The admin picks a cause
// with a tap, may name it and write a note, and marks it resolved; anyone
// else sees what was said.

export interface EventEdit {
  label?: string;
  cause?: string;
  note?: string;
  status?: EventStatus;
}

export interface EventEditModel {
  event: HomeEvent;
  isAdmin: boolean;
  onEdit: (edit: EventEdit) => void;
  // Whether the admin expects events of this kind from this sensor, and
  // how to say so. Left out: the page has no such control.
  expected?: boolean;
  onExpect?: (expected: boolean) => void;
}

function button(words: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "detail-button";
  element.textContent = words;
  element.addEventListener("click", onClick);
  return element;
}

function causeButtons(model: EventEditModel): HTMLElement {
  const chips = document.createElement("div");
  chips.className = "detail-chips";
  for (const [cause, words] of Object.entries(EVENT_CAUSES)) {
    const chosen = model.event.cause === cause;
    const chip = button(words, () =>
      model.onEdit({ cause: chosen ? "" : cause }),
    );
    chip.dataset.cause = cause;
    chip.setAttribute("aria-pressed", String(chosen));
    chips.append(chip);
  }
  return chips;
}

// The name and the note, saved together. While it holds something unsaved
// it is marked, so a redraw of the page leaves it alone.
function wordsForm(model: EventEditModel): HTMLElement {
  const { event } = model;
  const form = document.createElement("form");
  form.className = "event-words";
  const name = document.createElement("input");
  name.className = "detail-input";
  name.name = "label";
  name.maxLength = MAX_LABEL_LENGTH;
  name.autocomplete = "off";
  name.value = event.label ?? "";
  const unnamed = { ...event };
  delete unnamed.label;
  name.placeholder = eventTitle(unnamed);
  name.setAttribute("aria-label", "Name of the event");
  const words = document.createElement("textarea");
  words.className = "detail-input event-note";
  words.name = "note";
  words.rows = 3;
  words.maxLength = MAX_NOTE_LENGTH;
  words.value = event.note ?? "";
  words.placeholder = "A note: what happened, what was done";
  words.setAttribute("aria-label", "Note");
  const save = document.createElement("button");
  save.className = "detail-button";
  save.type = "submit";
  save.textContent = "Save";
  form.append(name, words, save);
  form.addEventListener("input", () => {
    form.dataset.dirty = "true";
  });
  form.addEventListener("submit", (submit) => {
    submit.preventDefault();
    delete form.dataset.dirty;
    model.onEdit({ label: name.value.trim(), note: words.value.trim() });
    name.blur();
    words.blur();
  });
  return form;
}

// Null when there is nothing to show: a visitor, and nothing said yet.
export function eventEditSection(model: EventEditModel): HTMLElement | null {
  const { event } = model;
  const resolved = event.status === "resolved";
  if (!model.isAdmin) {
    const said: [string, string][] = [];
    if (causeWords(event.cause)) said.push(["Cause", causeWords(event.cause)]);
    if (resolved) {
      said.push([
        "Status",
        event.expected ? "Expected from this sensor" : "Resolved",
      ]);
    }
    if (said.length === 0 && !event.note) return null;
    return section(
      "What it was",
      ...(said.length > 0 ? [rows(said)] : []),
      ...(event.note ? [note(event.note)] : []),
    );
  }
  const status = button(resolved ? "Open again" : "Mark as resolved", () =>
    model.onEdit({ status: resolved ? "open" : "resolved" }),
  );
  status.dataset.status = event.status;
  status.classList.add("event-status");
  const parts: HTMLElement[] = [
    causeButtons(model),
    wordsForm(model),
    status,
    note(
      "A resolved event stays in the graph and in the list, and no longer counts in the header.",
    ),
  ];
  const { onExpect } = model;
  if (onExpect) {
    const expected = model.expected === true;
    const expect = button("Expect this from this sensor", () =>
      onExpect(!expected),
    );
    expect.dataset.expect = "";
    expect.classList.add("event-status");
    expect.setAttribute("aria-pressed", String(expected));
    parts.push(
      expect,
      note(
        expected
          ? "On: new events like this from this sensor are marked resolved as they are found, and nobody is told. They still show in the graph."
          : "For what is unusual to the detector but no news to you, such as a sauna heating up. New events like this from this sensor are then marked resolved, with the cause picked above, and nobody is told.",
      ),
    );
  }
  return section("What it was", ...parts);
}
