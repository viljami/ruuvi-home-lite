import { readFileSync } from "fs";
import { DEFAULT_READINGS_PREFIX } from "./edgewit/readings-index.js";

// Settings for the NATS JetStream + Edgewit pipeline, from environment
// variables. Secrets come from `*_FILE` paths or the environment, never from
// the repository.

export interface PipelineConfig {
  storage: "edgewit" | "sqlite";
  edgewit: {
    url: string;
    username: string;
    token: string | null;
    readingsPrefix: string;
    sensorNamesIndex: string;
    retentionMonths: number;
  };
  nats: {
    servers: string;
    user: string | null;
    pass: string | null;
    stream: string;
    subjects: string[];
    consumer: string;
    maxAgeDays: number;
    maxBytes: number;
  };
  ingest: {
    sampleSeconds: number;
    batchSize: number;
  };
}

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {}

function integer(
  env: Env,
  name: string,
  fallback: number,
  min: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new ConfigError(`${name} must be an integer >= ${min}`);
  }
  return value;
}

// `NAME_FILE` wins over `NAME`, so Docker secrets work.
function secret(env: Env, name: string): string | null {
  const file = env[`${name}_FILE`];
  if (file) {
    return readFileSync(file, "utf8").trim();
  }
  return env[name] || null;
}

export function loadPipelineConfig(env: Env = process.env): PipelineConfig {
  // Existing installs keep Mosquitto + SQLite until they opt in.
  const storage = env.STORAGE ?? "sqlite";
  if (storage !== "edgewit" && storage !== "sqlite") {
    throw new ConfigError("STORAGE must be edgewit or sqlite");
  }
  const readingsPrefix = env.EDGEWIT_READINGS_PREFIX ?? DEFAULT_READINGS_PREFIX;
  const sensorNamesIndex =
    env.EDGEWIT_SENSOR_NAMES_INDEX ?? "ruuvi-sensor-names";
  if (sensorNamesIndex.startsWith(`${readingsPrefix}-`)) {
    // Readings are searched as `<prefix>-*`; the names index must not match.
    throw new ConfigError(
      "EDGEWIT_SENSOR_NAMES_INDEX must not start with the readings prefix",
    );
  }
  return {
    storage,
    edgewit: {
      url: env.EDGEWIT_URL ?? "http://localhost:9200",
      username: env.EDGEWIT_USERNAME ?? "edgewit",
      token: secret(env, "EDGEWIT_TOKEN"),
      readingsPrefix,
      sensorNamesIndex,
      retentionMonths: integer(env, "RETENTION_MONTHS", 36, 1),
    },
    nats: {
      servers: env.NATS_URL ?? "nats://localhost:4222",
      user: env.NATS_USER || null,
      pass: secret(env, "NATS_PASS"),
      stream: env.NATS_STREAM ?? "RUUVI",
      subjects: (env.NATS_SUBJECTS ?? "ruuvi.>")
        .split(",")
        .map((s) => s.trim()),
      consumer: env.NATS_CONSUMER ?? "edgewit-ingest",
      maxAgeDays: integer(env, "JETSTREAM_MAX_AGE_DAYS", 1095, 0),
      maxBytes: integer(env, "JETSTREAM_MAX_BYTES", -1, -1),
    },
    ingest: {
      sampleSeconds: integer(env, "SAMPLE_SECONDS", 10, 0),
      batchSize: integer(env, "INGEST_BATCH_SIZE", 500, 1),
    },
  };
}
