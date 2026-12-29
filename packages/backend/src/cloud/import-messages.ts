import type { ImportReport } from "./cloud-importer.js";

// What the importer's log says, for an owner who wants to know whether the
// history is in yet.

export function runMessages(report: ImportReport, dryRun: boolean): string[] {
  const { sensors, requests, published, unreadable, failed } = report;
  const lines = [
    `Ruuvi Cloud: ${dryRun ? "would import" : "imported"} ${published} readings ` +
      `of ${sensors} sensors with ${requests} requests` +
      (unreadable ? `; ${unreadable} were not readable` : "") +
      (failed.length ? `; skipped ${failed.join(", ")}` : ""),
  ];
  if (!dryRun) {
    lines.push(...historyMessages(report));
  }
  return lines;
}

function historyMessages(report: ImportReport): string[] {
  const { sensors, complete, noHistory } = report;
  if (sensors === 0) {
    return ["The Ruuvi account has no sensors to import"];
  }
  if (complete === sensors) {
    return [
      "History import is ready: everything Ruuvi Cloud has is in. " +
        "From now on only new gaps are filled",
    ];
  }
  const lines: string[] = [];
  if (noHistory > 0) {
    lines.push(
      `No history for ${noHistory} of ${sensors} sensors: ` +
        "the Ruuvi plan does not include it",
    );
  }
  if (complete + noHistory < sensors) {
    lines.push(
      `History import is not ready yet: ${complete} of ${sensors} sensors are ` +
        "done. It goes on in the next run",
    );
  }
  return lines;
}

export function progressMessage(from: number, report: ImportReport): string {
  const day = new Date(from * 1000).toISOString().slice(0, 10);
  return `History import has reached ${day}, ${report.published} readings so far`;
}
