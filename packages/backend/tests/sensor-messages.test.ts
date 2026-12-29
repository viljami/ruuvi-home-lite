import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SensorName } from "@ruuvi-home/shared";
import { registerSensorMessages } from "../src/sensor-messages.js";
import { SensorService } from "../src/sensor-service.js";
import type { MessageHandler } from "../src/web-server.js";

const MAC = "aa:bb:cc:dd:ee:ff";

function setup() {
  const stored = new Map<string, SensorName>();
  const record = (mac: string): SensorName =>
    stored.get(mac) ?? {
      sensorMac: mac,
      customName: "",
      createdAt: 1,
      updatedAt: 1,
    };
  const service = new SensorService({
    getSensorNames: async () => [...stored.values()],
    setSensorName: async (mac, customName) =>
      void stored.set(mac, { ...record(mac), customName }),
    deleteSensorName: async (mac) => void stored.delete(mac),
    setSensorTags: async (mac, tags) =>
      void stored.set(mac, { ...record(mac), tags }),
  });
  const handlers = new Map<string, MessageHandler>();
  const broadcasts: any[] = [];
  registerSensorMessages(
    {
      addHandler: (type, handler) => handlers.set(type, handler),
      broadcast: (message) => broadcasts.push(message),
    },
    service,
  );
  const adminToken = service.authenticateAdmin("changeme").token!;
  const send = async (request: Record<string, unknown>) => {
    const replies: any[] = [];
    await handlers.get(String(request.type))!(request, (m) => replies.push(m));
    return replies;
  };
  return { send, broadcasts, adminToken, stored };
}

describe("sensor name and tag messages", () => {
  beforeEach(() => {
    process.env.ADMIN_PASSWORD = "changeme";
  });
  afterEach(() => {
    delete process.env.ADMIN_PASSWORD;
  });

  it("names a sensor for the admin and tells every client", async () => {
    const { send, broadcasts, adminToken } = setup();
    const replies = await send({
      type: "setSensorName",
      sensorMac: MAC,
      customName: "Sauna",
      adminToken,
    });
    expect(replies).toEqual([
      {
        type: "sensorNameSet",
        success: true,
        sensorMac: MAC,
        customName: "Sauna",
      },
    ]);
    expect(broadcasts).toHaveLength(1);
    expect(broadcasts[0]).toMatchObject({
      type: "sensorNames",
      data: [{ sensorMac: MAC, customName: "Sauna" }],
    });
    expect(await send({ type: "getSensorNames" })).toEqual([broadcasts[0]]);
  });

  it("tags a sensor and removes its name", async () => {
    const { send, broadcasts, adminToken, stored } = setup();
    await send({
      type: "setSensorTags",
      sensorMac: MAC,
      tags: ["Outdoor"],
      adminToken,
    });
    expect(stored.get(MAC)?.tags).toEqual(["outdoor"]);
    const replies = await send({
      type: "deleteSensorName",
      sensorMac: MAC,
      adminToken,
    });
    expect(replies).toEqual([
      { type: "sensorNameDeleted", success: true, sensorMac: MAC },
    ]);
    expect(broadcasts).toHaveLength(2);
  });

  it.each([
    ["setSensorName", { customName: "Sauna" }],
    ["deleteSensorName", {}],
    ["setSensorTags", { tags: ["outdoor"] }],
  ])("refuses %s without the admin's token", async (type, fields) => {
    const { send, broadcasts, stored } = setup();
    for (const adminToken of ["wrong", undefined, 7, { $ne: "" }]) {
      const replies = await send({
        type,
        sensorMac: MAC,
        adminToken,
        ...fields,
      });
      expect(replies).toEqual([
        { type: "error", message: "Admin authentication required or expired" },
      ]);
    }
    expect(broadcasts).toEqual([]);
    expect(stored.size).toBe(0);
  });

  it("refuses values that are not what they should be", async () => {
    const { send, adminToken, stored } = setup();
    for (const request of [
      { type: "setSensorName", sensorMac: { a: 1 }, customName: "x" },
      { type: "setSensorName", sensorMac: MAC, customName: ["x"] },
      { type: "setSensorTags", sensorMac: MAC, tags: "outdoor" },
    ]) {
      const [reply] = await send({ ...request, adminToken });
      expect(reply.type).toBe("error");
    }
    expect(stored.size).toBe(0);
  });
});
