import { describe, expect, it, vi } from "vitest";
import {
  readingRows,
  renderSensorPage,
  sensorPageTitle,
  type SensorPageModel,
} from "../src/components/SensorPage/SensorPage.js";
import { DetailPage } from "../src/components/DetailPage/DetailPage.js";

const reading = {
  sensorMac: "aa:bb:cc:dd:ee:ff",
  temperature: 20,
  humidity: 50,
  pressure: 1001.26,
  batteryVoltage: 2876,
  timestamp: 100,
  secondsAgo: 5,
};

const model = (changes: Partial<SensorPageModel> = {}): SensorPageModel => ({
  sensorMac: "aa:bb:cc:dd:ee:ff",
  name: null,
  tags: [],
  reading,
  isAdmin: false,
  onRename: vi.fn(),
  onTags: vi.fn(),
  ...changes,
});

const text = (element: Element) => element.textContent ?? "";

describe("sensor page", () => {
  it("shows the reading with dew point and the water in the air", () => {
    expect(readingRows(reading)).toEqual([
      ["Temperature", "20.0 °C"],
      ["Humidity", "50.0 %"],
      ["Dew point", "9.3 °C"],
      ["Water in the air", "8.6 g/m³"],
      ["Pressure", "1001.3 hPa"],
      ["Battery", "2.88 V"],
    ]);
  });

  it("leaves out what the sensor does not measure", () => {
    expect(
      readingRows({ ...reading, humidity: null, pressure: null }).map(
        ([label]) => label,
      ),
    ).toEqual(["Temperature", "Battery"]);
  });

  it("is titled by the name, or the end of the address", () => {
    expect(sensorPageTitle(model({ name: "Sauna" }))).toBe("Sauna");
    expect(sensorPageTitle(model())).toBe("DD:EE:FF");
  });

  it("offers no settings to a visitor, only the tags", () => {
    const page = renderSensorPage(model({ tags: ["outdoor"] }));
    expect(page.querySelector("form, button")).toBeNull();
    expect(text(page)).toContain("Outdoor");
  });

  it("lets the admin rename, and clear the name", () => {
    const onRename = vi.fn();
    const page = renderSensorPage(
      model({ isAdmin: true, name: "Old", onRename }),
    );
    const input = page.querySelector("input")!;
    const form = page.querySelector("form")!;
    input.value = " New ";
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(onRename).toHaveBeenLastCalledWith("New");
    input.value = "";
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(onRename).toHaveBeenLastCalledWith("");
    input.value = "Old";
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(onRename).toHaveBeenCalledTimes(2);
  });

  it("lets the admin add and remove a tag", () => {
    const onTags = vi.fn();
    const page = renderSensorPage(
      model({ isAdmin: true, tags: ["sauna", "attic"], onTags }),
    );
    const button = (tag: string) =>
      page.querySelector<HTMLButtonElement>(`[data-tag="${tag}"]`)!;
    expect(button("sauna").getAttribute("aria-pressed")).toBe("true");
    expect(button("outdoor").getAttribute("aria-pressed")).toBe("false");
    // A tag of the admin's own making is kept and shown.
    expect(button("attic")).not.toBeNull();
    button("outdoor").click();
    expect(onTags).toHaveBeenLastCalledWith(["sauna", "attic", "outdoor"]);
    button("sauna").click();
    expect(onTags).toHaveBeenLastCalledWith(["attic"]);
  });

  it.each([
    ["ulko", [], "outdoor"],
    ["ulko", ["outdoor"], null],
    ["Työhuone", [], null],
    [null, [], null],
  ])("for a sensor named %s with tags %j suggests %s", (name, tags, tag) => {
    const onTags = vi.fn();
    const page = renderSensorPage(model({ isAdmin: true, name, tags, onTags }));
    const suggestion = page.querySelector<HTMLButtonElement>("[data-suggest]");
    expect(suggestion?.dataset.suggest ?? null).toBe(tag);
    suggestion?.click();
    if (tag) expect(onTags).toHaveBeenCalledWith([tag]);
  });
});

describe("DetailPage", () => {
  it("opens with a title, closes by its back button and by Escape", () => {
    const page = new DetailPage();
    document.body.append(page);
    const onClose = vi.fn();
    page.onClose = onClose;
    expect(page.isOpen).toBe(false);
    page.show("Sauna", document.createTextNode("content"));
    expect(page.isOpen).toBe(true);
    expect(text(page.querySelector(".detail-title")!)).toBe("Sauna");
    expect(document.activeElement).toBe(page.querySelector(".detail-back"));
    page.querySelector<HTMLButtonElement>(".detail-back")!.click();
    page.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(onClose).toHaveBeenCalledTimes(2);
    page.hide();
    expect(page.isOpen).toBe(false);
    expect(text(page.querySelector(".detail-body")!)).toBe("");
    page.remove();
  });

  it("keeps the focus on the same control when redrawn", () => {
    const page = new DetailPage();
    document.body.append(page);
    const content = () => {
      const button = document.createElement("button");
      button.dataset.tag = "outdoor";
      return button;
    };
    page.show("x", content());
    page.querySelector<HTMLButtonElement>("[data-tag]")!.focus();
    page.show("x", content());
    expect(document.activeElement).toBe(page.querySelector("[data-tag]"));
    page.remove();
  });
});
