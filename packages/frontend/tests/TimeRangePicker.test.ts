import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TimeRangePicker } from "../src/components/TimeRangePicker/TimeRangePicker.js";

const onPick = vi.fn();
let buttons: HTMLElement;
let dropdown: HTMLElement;
let select: HTMLSelectElement;
let picker: TimeRangePicker;

const active = () =>
  [...buttons.querySelectorAll<HTMLElement>(".active")].map(
    (button) => button.dataset.range,
  );

const busy = () =>
  [buttons, dropdown].map((element) => element.getAttribute("aria-busy"));

beforeEach(() => {
  onPick.mockClear();
  buttons = document.createElement("div");
  buttons.innerHTML = `
    <button data-range="hour">Hour</button>
    <button data-range="day" class="active">Day</button>
    <button data-range="week">Week</button>`;
  dropdown = document.createElement("div");
  select = document.createElement("select");
  dropdown.append(select);
  picker = new TimeRangePicker(buttons, select, onPick);
});

describe("TimeRangePicker", () => {
  it("offers the buttons' ranges in the dropdown, on the active one", () => {
    expect([...select.options].map((o) => [o.value, o.text])).toEqual([
      ["hour", "Hour"],
      ["day", "Day"],
      ["week", "Week"],
    ]);
    expect(select.value).toBe("day");
  });

  it("picks from the dropdown and moves the active button", () => {
    select.value = "week";
    select.dispatchEvent(new Event("change"));
    expect(onPick).toHaveBeenCalledExactlyOnceWith("week");
    expect(active()).toEqual(["week"]);
  });

  it("picks from the buttons and moves the dropdown", () => {
    buttons.querySelector<HTMLElement>("[data-range=hour]")!.click();
    expect(onPick).toHaveBeenCalledExactlyOnceWith("hour");
    expect(active()).toEqual(["hour"]);
    expect(select.value).toBe("hour");
  });

  it("is not loading at first", () => {
    expect(busy()).toEqual([null, null]);
  });

  it("marks the buttons and the dropdown while a window loads", () => {
    picker.setLoading(true);
    expect(busy()).toEqual(["true", "true"]);
    picker.setLoading(false);
    expect(busy()).toEqual([null, null]);
  });

  // A name without keyframes is no error in CSS: the ring just stands still.
  it("defines the animations that its styles use", () => {
    const css = readFileSync(
      "src/components/TimeRangePicker/TimeRangePicker.css",
      "utf8",
    );
    const used = [...css.matchAll(/([\w-]+) [\d.]+s\b/g)].map((m) => m[1]);
    const defined = [...css.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]);
    expect(used).toHaveLength(2);
    expect(defined).toEqual(expect.arrayContaining(used));
  });
});
