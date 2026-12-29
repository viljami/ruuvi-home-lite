import { describe, expect, it, vi } from "vitest";
import type { HeatingReport, RoomHeat } from "@ruuvi-home/shared";
import {
  followsWords,
  renderHeatingPage,
  roomWords,
} from "../src/components/HeatingPage/HeatingPage.js";

const room = (changes: Partial<RoomHeat> = {}): RoomHeat => ({
  sensorMac: "aa",
  average: 21.3,
  follows: 0.05,
  coolsPerHour: null,
  coolingStretches: 0,
  dampHours: 0,
  coldCornerHours: 0,
  ...changes,
});

const report = (changes: Partial<HeatingReport> = {}): HeatingReport => ({
  generatedAt: 1000,
  outdoorMac: "out",
  outdoorNow: -5.25,
  degreeDays: { week: 154, month: 640, days: 30 },
  rooms: [room(), room({ sensorMac: "bb", follows: 0.6 })],
  ventilation: [],
  ...changes,
});

const model = (
  data: HeatingReport | null | undefined,
  onOpenSensor = vi.fn(),
) => ({
  report: data,
  nameOf: (mac: string) => `Room ${mac}`,
  onOpenSensor,
});

describe("followsWords", () => {
  it.each([
    [0.05, /holds/i],
    [0.2, /a little/i],
    [0.6, /follows the weather/i],
    [null, /too few days/i],
  ])("%s: %s", (follows, words) => {
    expect(followsWords(follows)).toMatch(words);
  });
});

describe("roomWords", () => {
  it("is quiet about a dry room that was not seen cooling", () => {
    expect(roomWords(room())).toHaveLength(1);
  });

  it("says how fast the room cools, and from how many stretches", () => {
    const words = roomWords(room({ coolsPerHour: 0.42, coolingStretches: 3 }));
    expect(words.join(" ")).toMatch(/0\.4 °C an hour/);
    expect(words.join(" ")).toMatch(/the 3 times it cooled/);
  });

  it("warns about damp air and damp cold corners", () => {
    const words = roomWords(room({ dampHours: 5, coldCornerHours: 12 })).join(
      " ",
    );
    expect(words).toMatch(/5 h/);
    expect(words).toMatch(/12 h/);
    expect(words).toMatch(/mould/);
  });
});

describe("heating page", () => {
  it("waits for the report", () => {
    expect(renderHeatingPage(model(undefined)).textContent).toMatch(/working/i);
  });

  it("asks for an outdoor sensor when none is tagged", () => {
    expect(renderHeatingPage(model(null)).textContent).toMatch(/outdoor/i);
  });

  it("shows the weather the heating worked against", () => {
    const text = renderHeatingPage(model(report())).textContent ?? "";
    expect(text).toContain("-5.3 °C");
    expect(text).toContain("154");
    expect(text).toContain("640");
  });

  it("says when the month is not full yet", () => {
    const text =
      renderHeatingPage(
        model(report({ degreeDays: { week: 50, month: 50, days: 4 } })),
      ).textContent ?? "";
    expect(text).toMatch(/4 days/);
  });

  it("lists the rooms, the one that follows the weather most first", () => {
    const onOpenSensor = vi.fn();
    const page = renderHeatingPage(model(report(), onOpenSensor));
    const rooms = [...page.querySelectorAll<HTMLElement>("[data-room]")];
    expect(rooms.map((r) => r.dataset.room)).toEqual(["bb", "aa"]);
    expect(rooms[0]?.textContent).toContain("Room bb");
    expect(
      rooms[0]?.querySelector<HTMLElement>(".heating-bar-fill")?.style.width,
    ).toBe("60%");
    rooms[0]?.click();
    expect(onOpenSensor).toHaveBeenCalledWith("bb");
  });

  it("shows the ventilation of the rooms with a Ruuvi Air", () => {
    const page = renderHeatingPage(
      model(
        report({
          ventilation: [
            { sensorMac: "aa", airChanges: 0.3, stretches: 2 },
            { sensorMac: "bb", airChanges: null, stretches: 0 },
          ],
        }),
      ),
    );
    expect(page.textContent).toContain("0.3 air changes an hour");
    expect(page.textContent).toMatch(/Room bb.*not.*yet/);
  });

  it("has no ventilation section without a Ruuvi Air", () => {
    expect(renderHeatingPage(model(report())).textContent).not.toMatch(
      /air changes/,
    );
  });
});
