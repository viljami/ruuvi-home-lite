import { afterEach, describe, expect, it } from "vitest";
import { SensorService } from "../src/sensor-service.js";
import type { SensorNameStore } from "../src/sensor-store.js";

const names: SensorNameStore = {
  getSensorNames: async () => [],
  setSensorName: async () => {},
  deleteSensorName: async () => {},
};

describe("SensorService admin authentication", () => {
  afterEach(() => {
    delete process.env.ADMIN_PASSWORD;
  });

  it("is off when no ADMIN_PASSWORD is set", () => {
    expect(new SensorService(names).authenticateAdmin("x").success).toBe(false);
  });

  it("gives a token only for the right password", () => {
    process.env.ADMIN_PASSWORD = "changeme";
    const service = new SensorService(names);
    expect(service.authenticateAdmin("wrong").success).toBe(false);
    const ok = service.authenticateAdmin("changeme");
    expect(ok.success).toBe(true);
    expect(typeof ok.token).toBe("string");
  });
});
