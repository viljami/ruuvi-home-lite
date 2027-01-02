import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SavedList } from "../src/utils/SavedList.js";

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("SavedList", () => {
  it("has nothing until something is saved", () => {
    expect(new SavedList("list").read()).toBeNull();
  });

  it.each([[["a", "b"]], [[]]])("reads back %j after a reload", (values) => {
    new SavedList("list").write(values);
    expect(new SavedList("list").read()).toEqual(values);
  });

  it.each(["not json", "null", '"a"', '{"a":1}', "[1]"])(
    "ignores %s, which it did not write",
    (stored) => {
      localStorage.setItem("list", stored);
      expect(new SavedList("list").read()).toBeNull();
    },
  );

  it("does without a browser that refuses storage", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("denied");
    });
    const list = new SavedList("list");
    expect(() => list.write(["a"])).not.toThrow();
    expect(list.read()).toBeNull();
  });
});
