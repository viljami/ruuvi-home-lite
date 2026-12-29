import type { HomeEvent } from "./home-event.js";

// What the people of the home say an event was: a name, a cause from a
// short list, a note, and whether it is dealt with. Pure, so the backend
// (which checks that the admin asked) and its tests share one rulebook.

export const EVENT_CAUSES = {
  airing: "Window or door open",
  sauna: "Sauna",
  cooking: "Cooking",
  shower: "Shower or laundry",
  fire: "Fireplace or candles",
  guests: "People over",
  heating: "Heating changed",
  away: "Nobody home",
  weather: "Weather",
  sensor: "Sensor moved or faulty",
  other: "Something else",
} as const;

export type EventCause = keyof typeof EVENT_CAUSES;

export const MAX_LABEL_LENGTH = 60;
export const MAX_NOTE_LENGTH = 500;

export function causeWords(cause: string | undefined): string {
  return cause !== undefined && Object.hasOwn(EVENT_CAUSES, cause)
    ? EVENT_CAUSES[cause as EventCause]
    : "";
}

// Sets a text field, or takes it away when the text is empty.
function setText(
  event: HomeEvent,
  field: "label" | "cause" | "note",
  value: string,
): void {
  if (value) event[field] = value;
  else delete event[field];
}

// The event after the edit, or a sentence that says why not. Only the
// fields the edit names change; an empty text takes the text away.
export function applyEventEdit(
  event: HomeEvent,
  edit: unknown,
  now: number,
): HomeEvent | string {
  if (typeof edit !== "object" || edit === null) return "Nothing to change";
  const { label, cause, note, status } = edit as Record<string, unknown>;
  const next = { ...event };

  if (label !== undefined) {
    if (typeof label !== "string") return "The name must be text";
    // One line: the name goes into lists, titles and a mail's subject.
    const text = label.replace(/\s+/g, " ").trim();
    if (text.length > MAX_LABEL_LENGTH) {
      return `The name can be ${MAX_LABEL_LENGTH} characters at most`;
    }
    setText(next, "label", text);
  }
  if (cause !== undefined) {
    if (typeof cause !== "string" || (cause && !causeWords(cause))) {
      return "Unknown cause";
    }
    setText(next, "cause", cause);
  }
  if (note !== undefined) {
    if (typeof note !== "string") return "The note must be text";
    const text = note.trim();
    if (text.length > MAX_NOTE_LENGTH) {
      return `The note can be ${MAX_NOTE_LENGTH} characters at most`;
    }
    setText(next, "note", text);
  }
  if (status !== undefined) {
    if (status !== "open" && status !== "resolved") return "Unknown status";
    next.status = status;
    if (status === "open") {
      delete next.resolvedAt;
      delete next.expected;
    } else next.resolvedAt ??= now;
  }
  return next;
}
