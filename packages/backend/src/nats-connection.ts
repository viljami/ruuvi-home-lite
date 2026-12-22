import { connect, type NatsConnection } from "@nats-io/transport-node";
import type { PipelineConfig } from "./config.js";

// One connection for the ingester, the sensor-name bucket and the CLI.
// It reconnects forever, so a NATS restart only pauses ingest.
export function connectNats(
  nats: Pick<PipelineConfig["nats"], "servers" | "user" | "pass">,
  name: string,
  inboxPrefix?: string, // where this user may receive replies
): Promise<NatsConnection> {
  return connect({
    servers: nats.servers,
    name,
    maxReconnectAttempts: -1,
    ...(nats.user ? { user: nats.user } : {}),
    ...(nats.pass ? { pass: nats.pass } : {}),
    ...(inboxPrefix ? { inboxPrefix } : {}),
  });
}
