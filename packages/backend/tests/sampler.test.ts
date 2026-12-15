import { describe, expect, it } from "vitest";
import { Sampler } from "../src/ingest/sampler.js";

describe("Sampler", () => {
  it("keeps one reading per sensor per window", () => {
    const sampler = new Sampler(10);
    const kept = [0, 3, 9, 10, 15, 21].filter((t) => sampler.keep("a", t));
    expect(kept).toEqual([0, 10, 21]);
  });

  it("tracks sensors separately", () => {
    const sampler = new Sampler(10);
    expect([
      sampler.keep("a", 0),
      sampler.keep("b", 1),
      sampler.keep("a", 2),
    ]).toEqual([true, true, false]);
  });

  it("keeps a redelivery of the last kept reading", () => {
    const sampler = new Sampler(10);
    sampler.keep("a", 100);
    expect(sampler.keep("a", 100)).toBe(true);
  });

  it("recovers when the clock jumps back", () => {
    const sampler = new Sampler(10);
    sampler.keep("a", 1000);
    expect(sampler.keep("a", 500)).toBe(true);
    expect(sampler.keep("a", 505)).toBe(false);
  });

  it("keeps everything when the window is 0", () => {
    const sampler = new Sampler(0);
    expect([1, 1, 2].every((t) => sampler.keep("a", t))).toBe(true);
  });
});
