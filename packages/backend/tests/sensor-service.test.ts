import { afterEach, describe, expect, it } from "vitest";
import { SensorService } from "../src/sensor-service.js";
import type { SensorNameStore } from "../src/sensor-store.js";

const names: SensorNameStore = {
  getSensorNames: async () => [],
  setSensorName: async () => {},
  deleteSensorName: async () => {},
  setSensorTags: async () => {},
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

describe("SensorService tags", () => {
  afterEach(() => {
    delete process.env.ADMIN_PASSWORD;
  });

  function signedIn() {
    process.env.ADMIN_PASSWORD = "changeme";
    const saved: [string, string[]][] = [];
    const service = new SensorService({
      ...names,
      setSensorTags: async (mac, tags) => void saved.push([mac, tags]),
    });
    return {
      service,
      saved,
      token: service.authenticateAdmin("changeme").token!,
    };
  }

  it("saves cleaned tags for a signed-in admin", async () => {
    const { service, saved, token } = signedIn();
    const result = await service.setSensorTags(
      "AA:BB:CC:DD:EE:FF",
      ["Outdoor", "<b>north</b>"],
      token,
    );
    expect(result).toMatchObject({
      success: true,
      tags: ["outdoor", "bnorthb"],
    });
    expect(saved).toEqual([["aa:bb:cc:dd:ee:ff", ["outdoor", "bnorthb"]]]);
  });

  it.each([
    ["without signing in", "aa:bb:cc:dd:ee:ff", ["outdoor"], false],
    ["for an address that is not one", "nope", ["outdoor"], true],
    ["that are not a list", "aa:bb:cc:dd:ee:ff", "outdoor", true],
  ])("refuses tags %s", async (_name, mac, tags, useToken) => {
    const { service, saved, token } = signedIn();
    const result = await service.setSensorTags(
      mac,
      tags,
      useToken ? token : "x",
    );
    expect(result.success).toBe(false);
    expect(saved).toEqual([]);
  });
});
