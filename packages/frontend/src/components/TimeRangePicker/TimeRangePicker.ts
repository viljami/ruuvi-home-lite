import type { TimeRange } from "../../types/index.js";
import "./TimeRangePicker.css";

// The chart's time window, as a row of buttons or, where the header is
// narrow, a dropdown. Both are on the page and CSS shows one of them, so
// they always agree. The dropdown takes its options from the buttons.
export class TimeRangePicker {
  private readonly buttons: HTMLElement[];

  constructor(
    private readonly container: HTMLElement,
    private readonly select: HTMLSelectElement,
    private readonly onPick: (range: TimeRange) => void,
  ) {
    this.buttons = [...container.querySelectorAll<HTMLElement>("[data-range]")];
    this.select.replaceChildren(
      ...this.buttons.map((button) => {
        const option = document.createElement("option");
        option.value = button.dataset.range ?? "";
        option.textContent = button.textContent;
        option.selected = button.classList.contains("active");
        return option;
      }),
    );
    for (const button of this.buttons) {
      button.addEventListener("click", () => this.pick(button.dataset.range));
    }
    this.select.addEventListener("change", () => this.pick(this.select.value));
  }

  // Shows on the picked window that its data is on the way.
  setLoading(loading: boolean): void {
    for (const element of [this.container, this.select.parentElement]) {
      if (loading) element?.setAttribute("aria-busy", "true");
      else element?.removeAttribute("aria-busy");
    }
  }

  private pick(range: string | undefined): void {
    if (!range) return;
    this.select.value = range;
    for (const button of this.buttons) {
      button.classList.toggle("active", button.dataset.range === range);
    }
    this.onPick(range as TimeRange);
  }
}
