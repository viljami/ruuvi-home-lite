import { describe, expect, it } from "vitest";
import { JetStreamError } from "@nats-io/jetstream";
import { isHeartbeatsMissed } from "../src/ingest/nats-ingester.js";

describe("isHeartbeatsMissed", () => {
  it("matches the error a pull gives after missed heartbeats", () => {
    expect(isHeartbeatsMissed(new JetStreamError("heartbeats missed"))).toBe(
      true,
    );
  });

  it("does not match other errors", () => {
    expect(isHeartbeatsMissed(new JetStreamError("consumer deleted"))).toBe(
      false,
    );
    expect(isHeartbeatsMissed(new Error("connection closed"))).toBe(false);
  });
});
