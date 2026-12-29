import { describe, expect, it } from "vitest";
import {
  EVENT_CAUSES,
  applyEventEdit,
  causeWords,
  type HomeEvent,
} from "@ruuvi-home/shared";

const event: HomeEvent = {
  id: "climate-c10000000002-100",
  kind: "climate",
  sensorMac: "c1:00:00:00:00:02",
  start: 100,
  end: 700,
  score: 3,
  values: [],
  status: "open",
};

describe("applyEventEdit", () => {
  it("names, explains and resolves an event", () => {
    const edited = applyEventEdit(
      event,
      {
        label: " Sauna evening ",
        cause: "sauna",
        note: "Friday",
        status: "resolved",
      },
      5000,
    );
    expect(edited).toEqual({
      ...event,
      label: "Sauna evening",
      cause: "sauna",
      note: "Friday",
      status: "resolved",
      resolvedAt: 5000,
    });
  });

  it("keeps a name on one line", () => {
    const edited = applyEventEdit(event, { label: "Sauna\r\nBcc: x@y.org" }, 1);
    expect(edited).toMatchObject({ label: "Sauna Bcc: x@y.org" });
  });

  it("changes only what the edit names", () => {
    const named = { ...event, label: "Window", cause: "airing" };
    expect(applyEventEdit(named, { note: "left open" }, 1)).toEqual({
      ...named,
      note: "left open",
    });
  });

  it("takes an empty text as taking the text away", () => {
    const named = { ...event, label: "Window", cause: "airing", note: "x" };
    expect(
      applyEventEdit(named, { label: " ", cause: "", note: "" }, 1),
    ).toEqual(event);
  });

  it("forgets when it was resolved when it is opened again", () => {
    const resolved = { ...event, status: "resolved" as const, resolvedAt: 9 };
    expect(applyEventEdit(resolved, { status: "open" }, 10)).toEqual(event);
  });

  it("keeps the time of the first resolve", () => {
    const resolved = { ...event, status: "resolved" as const, resolvedAt: 9 };
    expect(applyEventEdit(resolved, { status: "resolved" }, 10)).toEqual(
      resolved,
    );
  });

  it.each([
    ["a cause that is not on the list", { cause: "aliens" }],
    ["a status that does not exist", { status: "gone" }],
    ["a name that is not text", { label: 5 }],
    ["a name that is too long", { label: "x".repeat(61) }],
    ["a note that is too long", { note: "x".repeat(501) }],
    ["an edit that is no object", null],
  ])("refuses %s", (_name, edit) => {
    expect(typeof applyEventEdit(event, edit, 1)).toBe("string");
  });
});

describe("causeWords", () => {
  it("has words for every cause", () => {
    for (const cause of Object.keys(EVENT_CAUSES)) {
      expect(causeWords(cause)).toMatch(/\S/);
    }
  });

  it("has none for an unknown cause", () => {
    expect(causeWords("aliens")).toBe("");
    expect(causeWords(undefined)).toBe("");
  });
});
