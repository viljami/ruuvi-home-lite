import { describe, expect, it } from "vitest";
import { progressMessage, runMessages } from "../src/cloud/import-messages.js";

const report = (values = {}) => ({
  sensors: 12,
  requests: 12,
  published: 0,
  unreadable: 0,
  failed: [],
  complete: 12,
  noHistory: 0,
  ...values,
});

describe("the importer's log", () => {
  it("says when the history is in", () => {
    const lines = runMessages(report(), false);
    expect(lines[0]).toBe(
      "Ruuvi Cloud: imported 0 readings of 12 sensors with 12 requests",
    );
    expect(lines[1]).toMatch(/^History import is ready/);
  });

  it("says when the Ruuvi plan has no history, and does not call that ready", () => {
    const text = runMessages(report({ complete: 0, noHistory: 12 }), false);
    expect(text).toHaveLength(2);
    expect(text[1]).toMatch(/^No history for 12 of 12 sensors/);
  });

  it("says when sensors are left for the next run", () => {
    const text = runMessages(report({ complete: 10, failed: ["a", "b"] }), false);
    expect(text[1]).toMatch(/not ready yet: 10 of 12/);
  });

  it("does not claim anything after a dry run", () => {
    expect(runMessages(report(), true)).toHaveLength(1);
  });

  it("tells how far back the import is", () => {
    expect(progressMessage(1_797_379_200, report({ published: 5 }))).toBe(
      "History import has reached 2026-12-16, 5 readings so far",
    );
  });
});
