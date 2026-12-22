import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import {
  ConfigError,
  loadCloudConfig,
  loadPipelineConfig,
  loadWebConfig,
} from "../src/config.js";

describe("loadPipelineConfig", () => {
  it("defaults to 3-year retention in both stores", () => {
    const config = loadPipelineConfig({});
    expect(config.edgewit.retentionDays).toBe(1095);
    expect(config.edgewit.readingsIndex).toBe("ruuvi-readings");
    expect(config.edgewit.hourlyIndex).toBe("ruuvi-hourly");
    expect(config.nats.maxAgeDays).toBe(1095);
    expect(config.nats.subjects).toEqual(["ruuvi.>"]);
    expect(config.nats.namesBucket).toBe("ruuvi_sensor_names");
    expect(config.edgewit.username).toBe("admin");
    expect(config.edgewit.password).toBeNull();
  });

  it.each([
    [{ EDGEWIT_PASSWORD: "pw", EDGEWIT_TOKEN: "old" }, "pw"],
    [{ EDGEWIT_TOKEN: "old" }, "old"], // installs from before Edgewit 3
  ])("reads the Edgewit password from %o", (env, expected) => {
    expect(loadPipelineConfig(env).edgewit.password).toBe(expected);
  });

  it("reads secrets from *_FILE first", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    writeFileSync(join(dir, "token"), "file-token\n");
    const config = loadPipelineConfig({
      EDGEWIT_TOKEN: "env-token",
      EDGEWIT_TOKEN_FILE: join(dir, "token"),
    });
    expect(config.edgewit.password).toBe("file-token");
  });

  it.each([
    ["RETENTION_DAYS", "0"],
    ["RETENTION_DAYS", "3651"],
    ["JETSTREAM_MAX_AGE_DAYS", "1.5"],
    ["INGEST_BATCH_SIZE", "0"],
    ["NATS_NAMES_BUCKET", "sensor.names"],
    ["EDGEWIT_HOURLY_INDEX", "ruuvi-readings"],
    ["EDGEWIT_READINGS_INDEX", "Ruuvi"],
    ["EDGEWIT_READINGS_INDEX", "a/b"],
  ])("rejects %s=%s", (name, value) => {
    expect(() => loadPipelineConfig({ [name]: value })).toThrow(ConfigError);
  });
});

describe("loadWebConfig", () => {
  it("defaults to 1 s between history and 0.5 s between latest requests", () => {
    expect(loadWebConfig({})).toEqual({
      historyMinIntervalMs: 1000,
      latestMinIntervalMs: 500,
    });
  });

  it("reads the intervals from the environment", () => {
    expect(
      loadWebConfig({
        WS_HISTORY_MIN_INTERVAL_MS: "200",
        WS_LATEST_MIN_INTERVAL_MS: "0",
      }),
    ).toEqual({ historyMinIntervalMs: 200, latestMinIntervalMs: 0 });
  });

  it.each(["-1", "1.5", "abc", "60001"])("rejects %s", (value) => {
    expect(() =>
      loadWebConfig({ WS_HISTORY_MIN_INTERVAL_MS: value }),
    ).toThrow(ConfigError);
  });
});

describe("loadCloudConfig", () => {
  it("is off without a token, and imports every sensor hourly", () => {
    expect(loadCloudConfig({})).toMatchObject({
      token: null,
      sensors: [],
      intervalMinutes: 60,
      nats: { user: "cloud" },
    });
  });

  it("reads the sensors as MAC addresses", () => {
    const env = { CLOUD_SENSORS: "AA:BB:CC:DD:EE:FF, aa:bb:cc:dd:ee:00" };
    expect(loadCloudConfig(env).sensors).toEqual([
      "aa:bb:cc:dd:ee:ff",
      "aa:bb:cc:dd:ee:00",
    ]);
    expect(() => loadCloudConfig({ CLOUD_SENSORS: "sauna" })).toThrow(
      ConfigError,
    );
  });
});
