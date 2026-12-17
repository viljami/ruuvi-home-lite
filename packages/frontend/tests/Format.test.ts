import { describe, expect, it } from "vitest";
import { oneDecimal } from "../src/utils/Format";

describe("oneDecimal", () => {
  it.each([
    [21.345, "21.3"],
    [21.35, "21.4"],
    [46.7075, "46.7"],
    [-5.06, "-5.1"],
    [-0.04, "0.0"],
    [0, "0.0"],
  ])("shows %d as %s", (value, text) => {
    expect(oneDecimal(value)).toBe(text);
  });
});
