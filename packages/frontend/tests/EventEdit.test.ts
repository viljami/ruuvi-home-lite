import { describe, expect, it, vi } from "vitest";
import type { HomeEvent } from "@ruuvi-home/shared";
import { eventEditSection } from "../src/components/EventPage/EventEdit.js";

const event = (changes: Partial<HomeEvent> = {}): HomeEvent => ({
  id: "e1",
  kind: "climate",
  sensorMac: "aa",
  start: 1000,
  end: 4600,
  score: 3,
  status: "open",
  values: [{ name: "temperature", value: 72.9, usual: 21.4 }],
  ...changes,
});

const text = (element: Element | null) => element?.textContent ?? "";

describe("what an event was", () => {
  it("shows nothing to a visitor while nobody has said anything", () => {
    expect(
      eventEditSection({ event: event(), isAdmin: false, onEdit: vi.fn() }),
    ).toBeNull();
  });

  it("shows a visitor what the admin said, with nothing to press", () => {
    const section = eventEditSection({
      event: event({
        cause: "sauna",
        note: "Friday sauna",
        status: "resolved",
      }),
      isAdmin: false,
      onEdit: vi.fn(),
    })!;
    expect(text(section)).toContain("Sauna");
    expect(text(section)).toContain("Friday sauna");
    expect(text(section)).toContain("Resolved");
    expect(section.querySelector("button, input, textarea")).toBeNull();
  });

  it("lets the admin pick a cause with one tap, and take it back", () => {
    const onEdit = vi.fn();
    const open = eventEditSection({ event: event(), isAdmin: true, onEdit })!;
    open.querySelector<HTMLButtonElement>('[data-cause="sauna"]')!.click();
    expect(onEdit).toHaveBeenCalledWith({ cause: "sauna" });

    const chosen = eventEditSection({
      event: event({ cause: "sauna" }),
      isAdmin: true,
      onEdit,
    })!;
    const button = chosen.querySelector<HTMLButtonElement>(
      '[data-cause="sauna"]',
    )!;
    expect(button.getAttribute("aria-pressed")).toBe("true");
    button.click();
    expect(onEdit).toHaveBeenLastCalledWith({ cause: "" });
  });

  it("saves the name and the note together", () => {
    const onEdit = vi.fn();
    const section = eventEditSection({
      event: event({ label: "Old" }),
      isAdmin: true,
      onEdit,
    })!;
    const name = section.querySelector<HTMLInputElement>(
      'input[name="label"]',
    )!;
    const note = section.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(name.value).toBe("Old");
    name.value = " Sauna evening ";
    note.value = "Guests over";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    const form = section.querySelector("form")!;
    expect(form.dataset.dirty).toBe("true");
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(onEdit).toHaveBeenCalledWith({
      label: "Sauna evening",
      note: "Guests over",
    });
    expect(form.dataset.dirty).toBeUndefined();
  });

  it.each([
    [false, true],
    [true, false],
  ])("turns expecting such events from %s to %s", (expected, next) => {
    const onExpect = vi.fn();
    const section = eventEditSection({
      event: event(),
      isAdmin: true,
      onEdit: vi.fn(),
      expected,
      onExpect,
    })!;
    const button = section.querySelector<HTMLButtonElement>("[data-expect]")!;
    expect(button.getAttribute("aria-pressed")).toBe(String(expected));
    button.click();
    expect(onExpect).toHaveBeenCalledWith(next);
  });

  it("tells a visitor that an event was expected", () => {
    const section = eventEditSection({
      event: event({ status: "resolved", expected: true }),
      isAdmin: false,
      onEdit: vi.fn(),
    })!;
    expect(text(section)).toContain("Expected from this sensor");
  });

  it.each([
    ["open", "Mark as resolved", "resolved"],
    ["resolved", "Open again", "open"],
  ] as const)("turns an %s event with “%s”", (status, words, next) => {
    const onEdit = vi.fn();
    const section = eventEditSection({
      event: event({ status }),
      isAdmin: true,
      onEdit,
    })!;
    const button = section.querySelector<HTMLButtonElement>("[data-status]")!;
    expect(text(button)).toBe(words);
    button.click();
    expect(onEdit).toHaveBeenCalledWith({ status: next });
  });
});
