import type { NatsConnection } from "@nats-io/transport-node";
import {
  COVERAGE_SUBJECT,
  parseCoverageRequest,
  type CoverageRequest,
  type CoverageResponse,
  type SlotRange,
} from "./coverage.js";

// Answers COVERAGE_SUBJECT requests from the Ruuvi Cloud importer. Read only:
// the importer learns where readings are missing without access to Edgewit.

export interface CoverageStore {
  coveredSlots(
    request: CoverageRequest,
  ): Promise<Record<string, SlotRange[]>>;
}

export async function answerCoverage(
  body: unknown,
  store: CoverageStore,
  caughtUp: () => boolean,
): Promise<CoverageResponse | { error: string }> {
  const request = parseCoverageRequest(body);
  if (!request) {
    return { error: "invalid request" };
  }
  if (!caughtUp()) {
    return { caughtUp: false, covered: {} };
  }
  try {
    return { caughtUp: true, covered: await store.coveredSlots(request) };
  } catch (error) {
    console.error("Coverage query failed:", String(error));
    return { error: "query failed" };
  }
}

export function serveCoverage(
  connection: NatsConnection,
  store: CoverageStore,
  caughtUp: () => boolean,
): void {
  connection.subscribe(COVERAGE_SUBJECT, {
    callback: (error, message) => {
      if (error) {
        // An older nats.conf does not let the app listen here.
        console.warn("No coverage service:", String(error));
        return;
      }
      void (async () => {
        let body: unknown = null;
        try {
          body = message.json();
        } catch {
          // Answered as an invalid request.
        }
        message.respond(
          JSON.stringify(await answerCoverage(body, store, caughtUp)),
        );
      })().catch((e) => console.error("Coverage answer failed:", String(e)));
    },
  });
}
