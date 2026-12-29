import { applyEventEdit, type HomeEvent } from "@ruuvi-home/shared";
import type { MessageServer } from "../sensor-messages.js";

// The dashboard's messages about events: everyone may read them, the admin
// may name, explain and resolve them. A change reaches every dashboard
// through the service's own broadcast.

export interface EventKeeper {
  current(): Promise<HomeEvent[]>;
  update(
    id: string,
    change: (event: HomeEvent) => HomeEvent,
  ): Promise<HomeEvent | null>;
}

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

export function registerEventMessages(
  server: MessageServer,
  events: EventKeeper,
  isAdmin: (token: string) => boolean,
  now: () => number = () => Math.floor(Date.now() / 1000),
): void {
  const failure = (message: string) => ({ type: "error", message });

  server.addHandler("getEvents", async (_request, reply) => {
    reply({ type: "events", data: await events.current() });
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
