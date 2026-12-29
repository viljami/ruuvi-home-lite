import { headers, type NatsConnection } from "@nats-io/transport-node";
import { jetstream } from "@nats-io/jetstream";
import {
  COVERAGE_SUBJECT,
  type CoverageRequest,
  type CoverageResponse,
  type SlotRange,
} from "../coverage.js";
import type { OutgoingReading } from "./cloud-importer.js";

// The importer's two uses of NATS: asking the app which slots have readings,
// and publishing readings to the stream.

export const CLOUD_INBOX = "_INBOX_cloud";
const COVERAGE_TIMEOUT_MS = 120_000; // a month of raw readings on a Pi
const WAIT_MS = 10_000;
const MAX_WAITS = 360; // an hour: a long replay ends the run instead
// A reading that just arrived makes the app say "not yet" for a moment, so
// only a longer wait is worth a line in the log.
const QUIET_WAITS = 6; // a minute
const PUBLISH_BATCH = 200;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Asks again while the app is still storing messages, or not answering yet.
export async function askCoverage(
  connection: NatsConnection,
  request: CoverageRequest,
  waitMs: number = WAIT_MS,
): Promise<Record<string, SlotRange[]>> {
  let reason = "";
  for (let i = 0; i < MAX_WAITS; i++) {
    try {
      const answer = await connection.request(
        COVERAGE_SUBJECT,
        JSON.stringify(request),
        { timeout: COVERAGE_TIMEOUT_MS },
      );
      const body = answer.json<CoverageResponse & { error?: string }>();
      if (!body.error && body.caughtUp) {
        return body.covered;
      }
      reason = body.error ?? "it is still storing the stream";
    } catch (error) {
      reason = String(error);
    }
    if (i === QUIET_WAITS) {
      console.log(`Waiting for the app: ${reason}`);
    }
    await sleep(waitMs);
  }
  throw new Error(`The app did not say where readings are missing: ${reason}`);
}

// Every reading is acknowledged by the stream, or this throws.
export async function publishReadings(
  connection: NatsConnection,
  readings: OutgoingReading[],
): Promise<void> {
  const stream = jetstream(connection);
  for (let i = 0; i < readings.length; i += PUBLISH_BATCH) {
    await Promise.all(
      readings.slice(i, i + PUBLISH_BATCH).map(({ subject, id, payload }) => {
        const h = headers();
        h.set("Nats-Msg-Id", id);
        return stream.publish(subject, payload, { headers: h });
      }),
    );
  }
}
