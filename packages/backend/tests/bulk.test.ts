import { describe, expect, it } from "vitest";
import {
  bulkBody,
  itemOutcome,
  parseBulkResponse,
} from "../src/edgewit/bulk.js";

const reading = {
  sensorMac: "aa:bb",
  temperature: 21.5,
  humidity: 40,
  timestamp: 1797345678,
  pressure: null,
  batteryVoltage: null,
  txPower: null,
  movementCounter: null,
  measurementSequence: 1,
  accelerationX: null,
  accelerationY: null,
  accelerationZ: null,
};

describe("bulkBody", () => {
  it("writes a create action and document per reading, newline terminated", () => {
    expect(bulkBody("r", [reading]).split("\n")).toEqual([
      '{"create":{"_index":"r","_id":"aa:bb-1797345678-1"}}',
      '{"sensorMac":"aa:bb","timestamp":1797345678,"temperature":21.5,"humidity":40,"dewPoint":7.32,"absoluteHumidity":7.53,"measurementSequence":1}',
      "",
    ]);
  });

  it("writes an index action to store a reading again", () => {
    expect(bulkBody("r", [reading], "index").split("\n")[0]).toBe(
      '{"index":{"_index":"r","_id":"aa:bb-1797345678-1"}}',
    );
  });
});

describe("itemOutcome", () => {
  it.each([
    [201, "stored"],
    [200, "stored"],
    [409, "duplicate"],
    [404, "retry"],
    [429, "retry"],
    [503, "retry"],
    [400, "rejected"],
    [413, "rejected"],
  ])("maps %i to %s", (status, outcome) => {
    expect(itemOutcome(status)).toBe(outcome);
  });
});

describe("parseBulkResponse", () => {
  // Shape copied from a real Edgewit _bulk response.
  const body = {
    errors: true,
    items: [
      { create: { _id: "a", status: 201, result: "created" } },
      {
        create: {
          _id: "a",
          status: 409,
          error: {
            type: "version_conflict_engine_exception",
            reason: "exists",
          },
        },
      },
      {
        create: {
          _id: "b",
          status: 404,
          error: {
            type: "index_not_found_exception",
            reason: "no such index [x]",
          },
        },
      },
      {
        create: {
          _id: "c",
          status: 400,
          error: { type: "strict_dynamic_mapping_exception", reason: "bogus" },
        },
      },
    ],
  };

  it("returns one outcome per item, in order", () => {
    expect(parseBulkResponse(body, 4)).toEqual([
      { outcome: "stored", reason: null },
      {
        outcome: "duplicate",
        reason: "version_conflict_engine_exception: exists",
      },
      {
        outcome: "retry",
        reason: "index_not_found_exception: no such index [x]",
      },
      {
        outcome: "rejected",
        reason: "strict_dynamic_mapping_exception: bogus",
      },
    ]);
  });

  it("retries everything when the item count does not match", () => {
    expect(parseBulkResponse(body, 5).every((r) => r.outcome === "retry")).toBe(
      true,
    );
  });
});
