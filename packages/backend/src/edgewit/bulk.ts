import type { ExtendedSensorReading } from "@ruuvi-home/shared";
import { readingDocument, readingId } from "./readings-index.js";

// `_bulk` with `create` actions: a reading that is already stored answers 409,
// which makes redelivery and duplicate gateways harmless. The background
// update of older readings (backfill/) sends `index` actions instead, which
// write the reading again under the same id.

export type BulkAction = "create" | "index";

export type ItemOutcome =
  | "stored" // written now
  | "duplicate" // already there (409): as good as stored
  | "retry" // transient: missing index, overload, server error
  | "rejected"; // the document itself is wrong (4xx): retrying cannot help

export function bulkBody(
  index: string,
  readings: ExtendedSensorReading[],
  action: BulkAction = "create",
): string {
  const lines: string[] = [];
  for (const reading of readings) {
    lines.push(
      JSON.stringify({
        [action]: {
          _index: index,
          _id: readingId(reading),
        },
      }),
      JSON.stringify(readingDocument(reading)),
    );
  }
  return lines.join("\n") + "\n";
}

export function itemOutcome(status: number): ItemOutcome {
  if (status >= 200 && status < 300) {
    return "stored";
  }
  if (status === 409) {
    return "duplicate";
  }
  if (status === 404 || status === 408 || status === 429 || status >= 500) {
    return "retry";
  }
  return "rejected";
}

export interface BulkItemResult {
  outcome: ItemOutcome;
  reason: string | null;
}

// One result per request item, in order. A response with the wrong number
// of items marks every item for retry.
export function parseBulkResponse(
  body: any,
  expectedItems: number,
): BulkItemResult[] {
  const items: any[] = Array.isArray(body?.items) ? body.items : [];
  if (items.length !== expectedItems) {
    return Array.from({ length: expectedItems }, () => ({
      outcome: "retry" as const,
      reason: "bulk response did not match the request",
    }));
  }
  return items.map((item) => {
    const result = item?.create ?? item?.index ?? {};
    const status = Number(result.status ?? 500);
    return {
      outcome: itemOutcome(status),
      reason: result.error
        ? `${result.error.type}: ${result.error.reason}`
        : null,
    };
  });
}
