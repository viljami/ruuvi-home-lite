import { describe, expect, it } from "vitest";
import {
  gaps,
  inRanges,
  parseCoverageRequest,
  slotRanges,
} from "../src/coverage.js";
import { answerCoverage } from "../src/coverage-service.js";
import { coverageQuery, parseCoverage } from "../src/edgewit/queries.js";

const MAC = "aa:bb:cc:dd:ee:ff";

describe("slots", () => {
  it("joins neighbouring slots", () => {
    expect(slotRanges([0, 900, 2700])).toEqual([
      [0, 1800],
      [2700, 3600],
    ]);
  });

  it.each([
    ["nothing covered", [], [[0, 3600]]],
    ["all covered", [[0, 3600]], []],
    ["a hole", [[0, 900], [1800, 3600]], [[900, 1800]]],
    ["both ends open", [[900, 1800]], [[0, 900], [1800, 3600]]],
    ["cover beyond the window", [[-900, 900], [2700, 4500]], [[900, 2700]]],
  ] as [string, [number, number][], [number, number][]][])(
    "finds the gaps with %s",
    (_name, covered, expected) => {
      expect(gaps(covered, 0, 3600)).toEqual(expected);
    },
  );

  it("includes a range's start and not its end", () => {
    expect([899, 900, 1799, 1800].map((s) => inRanges([[900, 1800]], s))).toEqual(
      [false, true, true, false],
    );
  });
});

describe("parseCoverageRequest", () => {
  const valid = { from: 0, to: 900, sensors: [MAC] };
  it("takes a valid request", () => {
    expect(parseCoverageRequest(valid)).toEqual(valid);
  });
  it.each([
    [null],
    [{ ...valid, to: 0 }],
    [{ ...valid, to: 90 * 86400 }],
    [{ ...valid, sensors: [] }],
    [{ ...valid, sensors: ["*"] }],
    [{ ...valid, sensors: Array(11).fill(MAC) }],
  ])("refuses %j", (body) => {
    expect(parseCoverageRequest(body)).toBeNull();
  });
});

describe("answerCoverage", () => {
  const request = { from: 0, to: 900, sensors: [MAC] };
  const store = { coveredSlots: async () => ({ [MAC]: [[0, 900]] as any }) };

  it("answers from the store only once ingest has caught up", async () => {
    expect(await answerCoverage(request, store, () => false)).toEqual({
      caughtUp: false,
      covered: {},
    });
    expect(await answerCoverage(request, store, () => true)).toEqual({
      caughtUp: true,
      covered: { [MAC]: [[0, 900]] },
    });
  });

  it("reports an error rather than a gap", async () => {
    const down = { coveredSlots: async () => Promise.reject(new Error("x")) };
    expect(await answerCoverage(request, down, () => true)).toEqual({
      error: "query failed",
    });
    expect(await answerCoverage({}, store, () => true)).toEqual({
      error: "invalid request",
    });
  });
});

describe("the coverage query", () => {
  it("asks for 15-minute slots of the given sensors", () => {
    const query: any = coverageQuery({ from: 0, to: 900, sensors: [MAC] });
    expect(query.query.bool.filter[1]).toEqual({ terms: { sensorMac: [MAC] } });
    expect(query.aggs.sensors.aggs.slots.date_histogram.fixed_interval).toBe(
      "900s",
    );
  });

  it("reads slots with readings, skipping empty ones", () => {
    const slots = { buckets: [
      { key: 0, doc_count: 3 },
      { key: 900_000, doc_count: 0 },
      { key: 1_800_000, doc_count: 1 },
    ] };
    expect(
      parseCoverage({ aggregations: { sensors: { buckets: [{ key: MAC, slots }] } } }),
    ).toEqual({ [MAC]: [[0, 900], [1800, 2700]] });
    expect(parseCoverage({})).toEqual({});
  });
});
