import { describe, expect, it } from "vitest";
import {
  SensorNames,
  nameKey,
  type NameBucket,
} from "../src/sensor-names.js";

// An in-memory stand-in for a NATS KV bucket, with delete markers.
function memoryBucket(): NameBucket {
  const entries = new Map<string, { operation: string; value: Uint8Array }>();
  return {
    get: async (key) => entries.get(key) ?? null,
    put: async (key, value) =>
      entries.set(key, { operation: "PUT", value: Buffer.from(value) }),
    delete: async (key) =>
      entries.set(key, { operation: "DEL", value: new Uint8Array() }),
    keys: async () =>
      (async function* () {
        for (const [key, entry] of entries) {
          if (entry.operation === "PUT") yield key;
        }
      })(),
  };
}

describe("SensorNames", () => {
  it("turns a MAC address into a valid KV key", () => {
    expect(nameKey("AA:BB:CC:DD:EE:FF")).toBe("aa-bb-cc-dd-ee-ff");
  });

  it("sets, renames and deletes, keeping the first createdAt", async () => {
    let now = 100;
    const names = new SensorNames(memoryBucket(), () => now);
    await names.setSensorName("bb:00", "Sauna");
    await names.setSensorName("aa:00", "Kitchen");
    now = 200;
    await names.setSensorName("bb:00", "Living room");

    expect(await names.getSensorNames()).toEqual([
      { sensorMac: "aa:00", customName: "Kitchen", createdAt: 100, updatedAt: 100 },
      {
        sensorMac: "bb:00",
        customName: "Living room",
        createdAt: 100,
        updatedAt: 200,
      },
    ]);

    await names.deleteSensorName("bb:00");
    expect((await names.getSensorNames()).map((n) => n.sensorMac)).toEqual([
      "aa:00",
    ]);
  });

  it("keeps tags beside the name, and each without the other", async () => {
    const names = new SensorNames(memoryBucket(), () => 100);
    await names.setSensorTags("aa:00", ["outdoor"]);
    expect(await names.getSensorNames()).toEqual([
      {
        sensorMac: "aa:00",
        customName: "",
        tags: ["outdoor"],
        createdAt: 100,
        updatedAt: 100,
      },
    ]);
    await names.setSensorName("aa:00", "Ulko");
    expect((await names.getSensorNames())[0]).toMatchObject({
      customName: "Ulko",
      tags: ["outdoor"],
    });
    await names.deleteSensorName("aa:00");
    expect((await names.getSensorNames())[0]).toMatchObject({
      customName: "",
      tags: ["outdoor"],
    });
    await names.setSensorTags("aa:00", []);
    expect(await names.getSensorNames()).toEqual([]);
  });
});
