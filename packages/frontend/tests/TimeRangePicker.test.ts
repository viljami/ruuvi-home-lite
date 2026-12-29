import { beforeEach, describe, expect, it, vi } from "vitest";
import { TimeRangePicker } from "../src/components/TimeRangePicker/TimeRangePicker.js";

const onPick = vi.fn();
let buttons: HTMLElement;
let select: HTMLSelectElement;

const active = () =>
  [...buttons.querySelectorAll<HTMLElement>(".active")].map(
    (button) => button.dataset.range,
  );

beforeEach(() => {
  onPick.mockClear();
  buttons = document.createElement("div");
  buttons.innerHTML = `
    <button data-range="hour">Hour</button>
    <button data-range="day" class="active">Day</button>
    <button data-range="week">Week</button>`;
  select = document.createElement("select");
  new TimeRangePicker(buttons, select, onPick);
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
});
