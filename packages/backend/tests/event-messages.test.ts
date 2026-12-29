import { describe, expect, it, vi } from "vitest";
import type { HomeEvent } from "@ruuvi-home/shared";
import { registerEventMessages } from "../src/anomaly/event-messages.js";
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
  registerEventMessages(
    {
      addHandler: (type, handler) => handlers.set(type, handler),
      broadcast: vi.fn(),
    },
    { current: async () => events, update },
    (token) => token === "good",
    () => 5000,
  );
  const ask = async (request: Record<string, unknown>) => {
    const replies: object[] = [];
    await handlers.get(String(request.type))!(request, (m) => replies.push(m));
    return replies;
  };
  return { ask, update, events: () => events };
}

describe("event messages", () => {
  it("gives everyone the events", async () => {
    const { ask } = setup();
    expect(await ask({ type: "getEvents" })).toEqual([
      { type: "events", data: [event] },
    ]);
  });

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
