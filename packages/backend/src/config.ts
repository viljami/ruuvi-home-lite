import { readFileSync } from "fs";
import { RUUVI_CLOUD_URL } from "./cloud/ruuvi-cloud-client.js";
import { DEFAULT_READINGS_INDEX } from "./edgewit/readings-index.js";

// Settings for the NATS JetStream + Edgewit pipeline, from environment
// variables. Secrets come from `*_FILE` paths or the environment, never from
// the repository.

export interface PipelineConfig {
  edgewit: {
    url: string;
    username: string;
    password: string | null;
    readingsIndex: string;
    hourlyIndex: string;
    retentionDays: number;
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
  max: number = Number.MAX_SAFE_INTEGER,
): number {
  const raw = env[name];
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(
      max === Number.MAX_SAFE_INTEGER
        ? `${name} must be an integer >= ${min}`
        : `${name} must be an integer from ${min} to ${max}`,
    );
  }
  return value;
}

// Lowercase letters, digits, - and _, not starting with - or _: a valid
// OpenSearch index name that also needs no escaping in a URL path.
function indexName(env: Env, name: string, fallback: string): string {
  const value = env[name] || fallback;
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(value)) {
    throw new ConfigError(
      `${name} may hold only lowercase letters, digits, - and _`,
    );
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

// How often one dashboard connection may ask for the same snapshot. A request
// inside the interval is not dropped: the newest one waits for the interval to
// end, so a quick range switch or a reconnect on wake still gets its data.
export interface WebConfig {
  historyMinIntervalMs: number;
  latestMinIntervalMs: number;
}

export function loadWebConfig(env: Env = process.env): WebConfig {
  return {
    historyMinIntervalMs: integer(env, "WS_HISTORY_MIN_INTERVAL_MS", 1000, 0, 60_000),
    latestMinIntervalMs: integer(env, "WS_LATEST_MIN_INTERVAL_MS", 500, 0, 60_000),
  };
}

// The Ruuvi Cloud importer (cloud-import.ts), a service of its own with its
// own NATS user.
export interface CloudConfig {
  token: string | null; // null: not logged in, nothing to import
  url: string;
  nats: { servers: string; user: string | null; pass: string | null };
  sensors: string[]; // lowercase MAC addresses; empty for all
  intervalMinutes: number;
  retentionDays: number;
  statePath: string;
}

export function loadCloudConfig(env: Env = process.env): CloudConfig {
  const sensors = (env.CLOUD_SENSORS ?? "")
    .split(",")
    .map((mac) => mac.trim().toLowerCase())
    .filter(Boolean);
  const wrong = sensors.find((m) => !/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/.test(m));
  if (wrong) {
    throw new ConfigError(
      `CLOUD_SENSORS must hold MAC addresses such as AA:BB:CC:DD:EE:FF, not ${wrong}`,
    );
  }
  return {
    token: secret(env, "RUUVI_CLOUD_TOKEN") || null,
    url: env.RUUVI_CLOUD_URL || RUUVI_CLOUD_URL,
    nats: {
      servers: env.NATS_URL ?? "nats://localhost:4222",
      user: env.NATS_USER || "cloud",
      pass: secret(env, "NATS_PASS"),
    },
    sensors,
    intervalMinutes: integer(env, "CLOUD_INTERVAL_MINUTES", 60, 15, 1440),
    retentionDays: integer(env, "RETENTION_DAYS", 1095, 1, 3650),
    statePath: env.CLOUD_STATE_FILE || "/app/state/cloud-import.json",
  };
}

export function loadPipelineConfig(env: Env = process.env): PipelineConfig {
  const namesBucket = env.NATS_NAMES_BUCKET ?? "ruuvi_sensor_names";
  if (!/^[-\w]+$/.test(namesBucket)) {
    throw new ConfigError("NATS_NAMES_BUCKET may hold only letters, digits, - and _");
  }
  const readingsIndex = indexName(env, "EDGEWIT_READINGS_INDEX", DEFAULT_READINGS_INDEX);
  const hourlyIndex = indexName(env, "EDGEWIT_HOURLY_INDEX", "ruuvi-hourly");
  if (hourlyIndex === readingsIndex) {
    throw new ConfigError(
      "EDGEWIT_HOURLY_INDEX and EDGEWIT_READINGS_INDEX must differ",
    );
  }
  return {
    edgewit: {
      url: env.EDGEWIT_URL ?? "http://localhost:9200",
      // Edgewit 3 users and roles. EDGEWIT_TOKEN is the name from before
      // Edgewit 3, when the password was Edgewit's own token.
      username: env.EDGEWIT_USERNAME || "admin",
      password: secret(env, "EDGEWIT_PASSWORD") ?? secret(env, "EDGEWIT_TOKEN"),
      readingsIndex,
      hourlyIndex,
      retentionDays: integer(env, "RETENTION_DAYS", 1095, 1, 3650),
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

// Where alert mail goes out (alerts/mailer.ts). Null until the owner sets
// an SMTP server with `install.sh --mail`.
export interface MailConfig {
  host: string;
  port: number;
  user: string | null;
  password: string | null;
  from: string;
}

export function loadMailConfig(env: Env = process.env): MailConfig | null {
  const host = env.SMTP_HOST;
  if (!host) return null;
  const user = env.SMTP_USER || null;
  const from = env.MAIL_FROM || user;
  if (!from) {
    throw new ConfigError("MAIL_FROM or SMTP_USER must name the sender");
  }
  return {
    host,
    port: integer(env, "SMTP_PORT", 587, 1, 65_535),
    user,
    password: secret(env, "SMTP_PASSWORD") || null,
    from,
  };
}

// The dashboard's own address, for links in alert mail. Optional.
export function dashboardUrl(env: Env = process.env): string | null {
  const url = env.DASHBOARD_URL;
  return url && /^https?:\/\/[^\s]+$/.test(url) ? url : null;
}
