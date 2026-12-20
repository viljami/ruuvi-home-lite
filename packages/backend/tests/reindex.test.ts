import { describe, expect, it } from "vitest";
import { rebuildReason } from "../src/reindex.js";

describe("rebuildReason", () => {
  it.each([
    { empty: false, legacy: [], expected: null },
    { empty: true, legacy: [], expected: "Edgewit has no readings index" },
    {
      empty: false,
      legacy: ["ruuvi-readings-2026.01"],
      expected: "Found monthly indices of an earlier version (ruuvi-readings-2026.01)",
    },
    {
      empty: true,
      legacy: ["ruuvi-readings-2026.01", "ruuvi-hourly-2026.01"],
      expected:
        "Found monthly indices of an earlier version (ruuvi-readings-2026.01, ruuvi-hourly-2026.01)",
    },
  ])("empty=$empty legacy=$legacy", ({ empty, legacy, expected }) => {
    expect(rebuildReason(empty, legacy)).toBe(expected);
  });
});
