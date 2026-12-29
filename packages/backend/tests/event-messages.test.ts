import { describe, expect, it, vi } from "vitest";
import type { EventMute, HomeEvent } from "@ruuvi-home/shared";
import {
  MuteKeeper,
  registerEventMessages,
} from "../src/anomaly/event-messages.js";
import type { MessageHandler } from "../src/web-server.js";

const event: HomeEvent = {
  id: "climate-c10000000002-100",
  kind: "climate",
  sensorMac: "c1:00:00:00:00:02",
  start: 100,
  end: 700,
  score: 3,
  values: [],
  status: "open",
};

function setup() {
  let events = [event];
  const handlers = new Map<string, MessageHandler>();
  const update = vi.fn(
    async (id: string, change: (event: HomeEvent) => HomeEvent) => {
      const index = events.findIndex((one) => one.id === id);
      if (index === -1) return null;
      events = events.map((one, i) => (i === index ? change(one) : one));
      return events[index]!;
    },
  );
  let stored: EventMute[] = [];
  const broadcast = vi.fn();
  registerEventMessages(
    { addHandler: (type, handler) => handlers.set(type, handler), broadcast },
    { current: async () => events, update },
    new MuteKeeper({
      read: async () => stored,
      write: async (next) => {
        stored = next;
      },
    }),
    (token) => token === "good",
    () => 5000,
  );
  const ask = async (request: Record<string, unknown>) => {
    const replies: object[] = [];
    await handlers.get(String(request.type))!(request, (m) => replies.push(m));
    return replies;
  };
  return { ask, update, broadcast, events: () => events, mutes: () => stored };
}

describe("event messages", () => {
  it("gives everyone the events", async () => {
    const { ask } = setup();
    expect(await ask({ type: "getEvents" })).toEqual([
      { type: "events", data: [event], muted: [] },
    ]);
  });

  it("lets the admin expect a kind of event from a sensor", async () => {
    const { ask, broadcast, events, mutes } = setup();
    const replies = await ask({
      type: "setEventMute",
      adminToken: "good",
      sensorMac: event.sensorMac,
      kind: "climate",
      muted: true,
      cause: "sauna",
    });
    const rule = {
      sensorMac: event.sensorMac,
      kind: "climate",
      cause: "sauna",
    };
    expect(replies).toEqual([]);
    expect(mutes()).toEqual([rule]);
    // Its open event is resolved with it, and everyone hears.
    const resolved = {
      ...event,
      status: "resolved",
      resolvedAt: 5000,
      expected: true,
      cause: "sauna",
    };
    expect(events()).toEqual([resolved]);
    expect(broadcast).toHaveBeenCalledWith({
      type: "events",
      data: [resolved],
      muted: [rule],
    });
  });

  it.each([
    [
      "anyone else",
      { adminToken: "bad", kind: "climate", muted: true },
      /Admin/,
    ],
    [
      "an unknown kind",
      { adminToken: "good", kind: "noise", muted: true },
      /kind/,
    ],
  ])(
    "does not let %s change what is expected",
    async (_name, request, message) => {
      const { ask, broadcast, mutes } = setup();
      const replies = await ask({
        type: "setEventMute",
        sensorMac: event.sensorMac,
        ...request,
      });
      expect(replies).toEqual([
        { type: "error", message: expect.stringMatching(message) },
      ]);
      expect(mutes()).toEqual([]);
      expect(broadcast).not.toHaveBeenCalled();
    },
  );

  it("lets the admin name and resolve an event", async () => {
    const { ask, events } = setup();
    const replies = await ask({
      type: "updateEvent",
      adminToken: "good",
      id: event.id,
      label: "Sauna",
      cause: "sauna",
      status: "resolved",
    });
    expect(replies).toEqual([]);
    expect(events()).toEqual([
      {
        ...event,
        label: "Sauna",
        cause: "sauna",
        status: "resolved",
        resolvedAt: 5000,
      },
    ]);
  });

  it.each([
    ["anyone else", { adminToken: "bad", label: "x" }, /Admin/],
    ["no token", { label: "x" }, /Admin/],
    ["an unknown event", { adminToken: "good", id: "nope" }, /No such event/],
    ["an unknown cause", { adminToken: "good", cause: "aliens" }, /cause/],
  ])("refuses %s and stores nothing", async (_name, request, message) => {
    const { ask, update, events } = setup();
    const replies = await ask({
      type: "updateEvent",
      id: event.id,
      ...request,
    });
    expect(replies).toEqual([
      { type: "error", message: expect.stringMatching(message) },
    ]);
    expect(update).not.toHaveBeenCalled();
    expect(events()).toEqual([event]);
  });
});
