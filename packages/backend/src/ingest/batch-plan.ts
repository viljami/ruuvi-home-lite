import type { ExtendedSensorReading } from "@ruuvi-home/shared";
import { parseGatewayMessage } from "../gateway-message.js";
import { findInvalidField } from "../reading-validator.js";
import type { BulkItemResult } from "../edgewit/bulk.js";

// Decides what happens to each message of a fetched batch. Pure: the
// ingester applies the decisions to real JetStream messages.
//
// - ack:  done (stored, already stored, a gateway status message, or a
//         reading older than the retention window)
// - term: can never be stored (unparseable, invalid, rejected by the
//         mapping); it stays in the stream for replay after a fix
// - nak:  try again later (Edgewit down or overloaded)

export type Decision = "ack" | "term" | "nak";

export interface IncomingMessage {
  subject: string;
  data: Uint8Array;
  // When JetStream stored the message. Validation compares the reading's
  // clock to this, so a backlog replayed hours later is still accepted.
  storedAtSeconds: number;
}

export interface Plan {
  // Readings to write, with the index of the message each came from.
  writes: { message: number; reading: ExtendedSensorReading }[];
  // Messages already decided without a write.
  decided: { message: number; decision: Decision; reason: string }[];
}

// `oldestKeptSeconds`: readings before it are past retention. A replay of
// the stream skips them instead of recreating months the retention job
// already deleted.
export function planBatch(
  messages: IncomingMessage[],
  oldestKeptSeconds: number,
): Plan {
  const plan: Plan = { writes: [], decided: [] };
  messages.forEach((message, index) => {
    const parsed = parseGatewayMessage(
      message.subject,
      message.data,
      message.storedAtSeconds,
    );
    if (!parsed.ok) {
      plan.decided.push({
        message: index,
        decision: parsed.reason === "gateway-status" ? "ack" : "term",
        reason: parsed.reason,
      });
      return;
    }
    const invalid = findInvalidField(parsed.reading, message.storedAtSeconds);
    if (invalid) {
      plan.decided.push({
        message: index,
        decision: "term",
        reason: `invalid ${invalid}`,
      });
      return;
    }
    if (parsed.reading.timestamp < oldestKeptSeconds) {
      plan.decided.push({
        message: index,
        decision: "ack",
        reason: "past retention",
      });
      return;
    }
    plan.writes.push({ message: index, reading: parsed.reading });
  });
  return plan;
}

export function decisionFor(result: BulkItemResult): Decision {
  switch (result.outcome) {
    case "stored":
    case "duplicate":
      return "ack";
    case "rejected":
      return "term";
    case "retry":
      return "nak";
  }
}
