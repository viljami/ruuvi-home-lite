import {
  applyEventEdit,
  applyMute,
  changeMutes,
  type EventMute,
  type EventsMessage,
  type HomeEvent,
} from "@ruuvi-home/shared";
import type { MessageServer } from "../sensor-messages.js";

// The dashboard's messages about events: everyone may read them, the admin
// may name, explain and resolve them, and say which ones the home expects.
// A change to an event reaches every dashboard through the service's own
// broadcast.

export interface EventKeeper {
  current(): Promise<HomeEvent[]>;
  update(
    id: string,
    change: (event: HomeEvent) => HomeEvent,
  ): Promise<HomeEvent | null>;
}

export interface MuteStore {
  read(): Promise<EventMute[]>;
  write(mutes: EventMute[]): Promise<void>;
}

// Which events the admin expects, kept in NATS and in memory.
export class MuteKeeper {
  private mutes: EventMute[] | null = null;

  constructor(private readonly store: MuteStore) {}

  async current(): Promise<EventMute[]> {
    this.mutes ??= await this.store.read();
    return this.mutes;
  }

  // A sentence when the change is refused.
  async change(request: unknown): Promise<string | null> {
    const next = changeMutes(await this.current(), request);
    if (typeof next === "string") return next;
    await this.store.write(next);
    this.mutes = next;
    return null;
  }
}

export async function eventsMessage(
  events: readonly HomeEvent[],
  mutes: MuteKeeper,
): Promise<EventsMessage> {
  return { type: "events", data: [...events], muted: await mutes.current() };
}

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

export function registerEventMessages(
  server: MessageServer,
  events: EventKeeper,
  mutes: MuteKeeper,
  isAdmin: (token: string) => boolean,
  now: () => number = () => Math.floor(Date.now() / 1000),
): void {
  const failure = (message: string) => ({ type: "error", message });

  server.addHandler("getEvents", async (_request, reply) => {
    reply(await eventsMessage(await events.current(), mutes));
  });

  // The admin expects one kind of event from one sensor, or no longer
  // does. Its open events are resolved with it; everyone hears the list.
  server.addHandler("setEventMute", async (request, reply) => {
    if (!isAdmin(text(request.adminToken))) {
      reply(failure("Admin authentication required or expired"));
      return;
    }
    const refused = await mutes.change(request);
    if (refused) {
      reply(failure(refused));
      return;
    }
    const rules = await mutes.current();
    for (const event of await events.current()) {
      if (applyMute(event, rules, now()) !== event) {
        await events.update(event.id, (latest) =>
          applyMute(latest, rules, now()),
        );
      }
    }
    server.broadcast(await eventsMessage(await events.current(), mutes));
  });

  server.addHandler("updateEvent", async (request, reply) => {
    if (!isAdmin(text(request.adminToken))) {
      reply(failure("Admin authentication required or expired"));
      return;
    }
    const id = text(request.id);
    const event = (await events.current()).find((one) => one.id === id);
    if (!event) {
      reply(failure("No such event"));
      return;
    }
    // The edit is checked before anything is stored.
    const edited = applyEventEdit(event, request, now());
    if (typeof edited === "string") {
      reply(failure(edited));
      return;
    }
    await events.update(id, (latest) => {
      const again = applyEventEdit(latest, request, now());
      return typeof again === "string" ? latest : again;
    });
  });
}
