import { describe, expect, it, vi } from "vitest";
import {
  SENSOR_COLORS,
  UNKNOWN_SENSOR_COLOR,
  nextSensorColor,
} from "@ruuvi-home/shared";
import { SensorColors } from "../src/sensor-colors.js";

describe("nextSensorColor", () => {
  it("gives every colour once before any twice", () => {
    const taken: string[] = [];
    for (let i = 0; i < SENSOR_COLORS.length; i++) {
      taken.push(nextSensorColor(taken));
    }
    expect(taken).toEqual(SENSOR_COLORS);
    expect(new Set(taken).size).toBe(SENSOR_COLORS.length);
    expect(taken).not.toContain(UNKNOWN_SENSOR_COLOR);
    expect(nextSensorColor(taken)).toBe(SENSOR_COLORS[0]);
  });

  it("ignores stored colours that are no longer in the list", () => {
    expect(nextSensorColor(["#123456"])).toBe(SENSOR_COLORS[0]);
  });
});

describe("SensorColors", () => {
  it("asks the store once per sensor and tells when one was given", async () => {
    const assignColors = vi.fn(async () => true);
    const onAssigned = vi.fn();
    const colors = new SensorColors({ assignColors }, onAssigned);
    await colors.ensure(["BB:00", "aa:00"]);
    await colors.ensure(["aa:00"]);
    await colors.ensure(["bb:00"]);
    expect(assignColors.mock.calls).toEqual([[["aa:00", "bb:00"]]]);
    expect(onAssigned).toHaveBeenCalledTimes(1);
  });

  it("tells nobody when all had a colour", async () => {
    const onAssigned = vi.fn();
    await new SensorColors(
      { assignColors: async () => false },
      onAssigned,
    ).ensure(["aa:00"]);
    expect(onAssigned).not.toHaveBeenCalled();
  });

  it("tries again at the next reading after a failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const assignColors = vi
      .fn<() => Promise<boolean>>()
      .mockRejectedValueOnce(new Error("NATS is away"))
      .mockResolvedValue(true);
    const colors = new SensorColors({ assignColors }, () => {});
    await colors.ensure(["aa:00"]);
    await colors.ensure(["aa:00"]);
    expect(assignColors).toHaveBeenCalledTimes(2);
  });
});
