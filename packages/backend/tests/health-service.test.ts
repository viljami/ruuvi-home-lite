import { describe, expect, it, vi } from "vitest";
import type { SensorFacts } from "@ruuvi-home/shared";
import {
  HealthService,
  sensorHealthMessage,
} from "../src/health/health-service.js";

const NOW = 1_000_000;
const facts = (changes: Partial<SensorFacts> = {}): SensorFacts => ({
  sensorMac: "aa",
  lastSeen: NOW - 10,
  temperature: 21,
  batteryVoltage: 2950,
  rssi: -60,
  received: 1,
  ...changes,
});

function setup(first: SensorFacts[], latest: any[] = []) {
  const source = {
    healthFacts: vi.fn(async () => first),
    getLatestSensorReadings: vi.fn(async () => latest),
  };
  const onChange = vi.fn();
  return {
    source,
    onChange,
    service: new HealthService(source, onChange, () => NOW),
  };
}

describe("HealthService", () => {
  it("reports, and tells only when what is wrong changes", async () => {
    const { source, onChange, service } = setup([facts()]);
    expect((await service.current())!.sensors[0]!.issues).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(1);

    source.healthFacts.mockResolvedValue([
      facts({ rssi: -61, received: 0.98 }),
    ]);
    await service.refresh();
    expect(onChange).toHaveBeenCalledTimes(1);

    source.healthFacts.mockResolvedValue([facts({ batteryVoltage: 2300 })]);
    await service.refresh();
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.lastCall![0].sensors[0].issues[0].kind).toBe(
      "battery-low",
    );
  });

  it("includes a sensor silent for longer than a day", async () => {
    const { service } = setup(
      [facts()],
      [
        { sensorMac: "aa", timestamp: NOW - 10, temperature: 21 },
        { sensorMac: "bb", timestamp: NOW - 3 * 86_400, temperature: 4 },
      ],
    );
    const report = (await service.current())!;
    expect(report.sensors.map((s) => s.sensorMac)).toEqual(["aa", "bb"]);
    expect(report.sensors[1]!.issues[0]).toMatchObject({
      kind: "silent",
      title: "No readings for 3 days",
    });
  });

  it("keeps the last report when Edgewit does not answer", async () => {
    const { source, service } = setup([facts()]);
    const report = await service.current();
    source.healthFacts.mockRejectedValue(new Error("down"));
    expect(await service.refresh()).toBe(report);
  });

  it("says how far an update of older readings is, only while it runs", async () => {
    const report = (await setup([facts()]).service.current())!;
    expect(
      sensorHealthMessage(report, { state: "running", percent: 43 }),
    ).toMatchObject({ type: "sensorHealth", historyUpdatePercent: 43 });
    expect(
      sensorHealthMessage(report, { state: "done", percent: 100 }),
    ).not.toHaveProperty("historyUpdatePercent");
  });
});
