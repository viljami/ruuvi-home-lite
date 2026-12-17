import { describe, expect, it } from "vitest";
import { PreferExtended } from "../src/ingest/prefer-extended.js";

describe("PreferExtended", () => {
  it("keeps format 6 until the sensor's E1 is heard, then skips it", () => {
    const formats = new PreferExtended(600);
    expect(formats.keep("aa", 6, 100)).toBe(true);
    expect(formats.keep("aa", 0xe1, 101)).toBe(true);
    expect(formats.keep("aa", 6, 102)).toBe(false);
    expect(formats.keep("aa", 6, 701)).toBe(false);
  });

  it("keeps format 6 again once the sensor's E1 has been missing a while", () => {
    const formats = new PreferExtended(600);
    formats.keep("aa", 0xe1, 100);
    expect(formats.keep("aa", 6, 701)).toBe(true);
  });

  it("decides per sensor, and never skips other formats", () => {
    const formats = new PreferExtended(600);
    formats.keep("aa", 0xe1, 100);
    expect(formats.keep("bb", 6, 100)).toBe(true);
    expect(formats.keep("aa", 5, 100)).toBe(true);
    expect(formats.keep("aa", 0xe1, 100)).toBe(true);
  });
});
