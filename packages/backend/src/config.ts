import { readFileSync } from "fs";
import { DEFAULT_READINGS_PREFIX } from "./edgewit/readings-index.js";

// Settings for the NATS JetStream + Edgewit pipeline, from environment
// variables. Secrets come from `*_FILE` paths or the environment, never from
// the repository.

export interface PipelineConfig {
  edgewit: {
    url: string;
    username: string;
    token: string | null;
    readingsPrefix: string;
    hourlyPrefix: string;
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
    namesBucket: string;
  };
  ingest: {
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
  const namesBucket = env.NATS_NAMES_BUCKET ?? "ruuvi_sensor_names";
  if (!/^[-\w]+$/.test(namesBucket)) {
    throw new ConfigError("NATS_NAMES_BUCKET may hold only letters, digits, - and _");
  }
  const readingsPrefix = env.EDGEWIT_READINGS_PREFIX ?? DEFAULT_READINGS_PREFIX;
  const hourlyPrefix = env.EDGEWIT_HOURLY_PREFIX ?? "ruuvi-hourly";
  if (
    hourlyPrefix.startsWith(`${readingsPrefix}-`) ||
    readingsPrefix.startsWith(`${hourlyPrefix}-`) ||
    hourlyPrefix === readingsPrefix
  ) {
    // Each is searched as `<prefix>-*`; neither may match the other.
    throw new ConfigError(
      "EDGEWIT_HOURLY_PREFIX and EDGEWIT_READINGS_PREFIX must not overlap",
    );
  }
  return {
    edgewit: {
      url: env.EDGEWIT_URL ?? "http://localhost:9200",
      username: env.EDGEWIT_USERNAME ?? "edgewit",
      token: secret(env, "EDGEWIT_TOKEN"),
      readingsPrefix,
      hourlyPrefix,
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
      namesBucket,
    },
    ingest: {
      batchSize: integer(env, "INGEST_BATCH_SIZE", 500, 1),
    },
  };
}
