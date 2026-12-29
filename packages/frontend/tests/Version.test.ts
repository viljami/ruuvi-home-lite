import { describe, expect, it } from "vitest";
import { versionText } from "../src/utils/Version.js";

describe("version text", () => {
  it.each([
    ["a build of a known commit", "3.2.0", "5fbc687", "3.2.0 (5fbc687)"],
    ["a build without git", "3.2.0", "", "3.2.0"],
    ["no build at all", undefined, undefined, "development"],
  ])("tells %s", (_, version, commit, text) => {
    expect(versionText(version, commit)).toBe(text);
  });
});
