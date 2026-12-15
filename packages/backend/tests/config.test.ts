import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { ConfigError, loadPipelineConfig } from "../src/config.js";

describe("loadPipelineConfig", () => {
  it("keeps existing installs on SQLite until STORAGE=edgewit", () => {
    expect(loadPipelineConfig({}).storage).toBe("sqlite");
    expect(loadPipelineConfig({ STORAGE: "edgewit" }).storage).toBe("edgewit");
  });

  it("defaults to 3-year retention in both stores and 10 s sampling", () => {
    const config = loadPipelineConfig({});
    expect(config.edgewit.retentionMonths).toBe(36);
    expect(config.nats.maxAgeDays).toBe(1095);
    expect(config.nats.subjects).toEqual(["ruuvi.>"]);
    expect(config.ingest.sampleSeconds).toBe(10);
    expect(config.edgewit.token).toBeNull();
  });

  it("reads secrets from *_FILE first", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    writeFileSync(join(dir, "token"), "file-token\n");
    const config = loadPipelineConfig({
      EDGEWIT_TOKEN: "env-token",
      EDGEWIT_TOKEN_FILE: join(dir, "token"),
    });
    expect(config.edgewit.token).toBe("file-token");
  });

  it.each([
    ["SAMPLE_SECONDS", "-1"],
    ["RETENTION_MONTHS", "0"],
    ["JETSTREAM_MAX_AGE_DAYS", "1.5"],
    ["STORAGE", "postgres"],
    ["EDGEWIT_SENSOR_NAMES_INDEX", "ruuvi-readings-names"],
  ])("rejects %s=%s", (name, value) => {
    expect(() => loadPipelineConfig({ [name]: value })).toThrow(ConfigError);
  });
});
