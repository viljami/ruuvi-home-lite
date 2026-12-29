import { causeWords } from "./event-edit.js";
import type { EventKind, HomeEvent } from "./home-event.js";

// Events that are expected: a sauna that heats up every Friday is unusual
// to the detector and no news to the home. The admin marks one kind of
// event from one sensor as expected; new ones are then resolved as they
// are found, and nobody is told. They still show in the graph and the list.

export interface EventMute {
  sensorMac: string;
  kind: EventKind;
  // What such events are, from the list of causes.
  cause?: string;
}

export const MAX_MUTES = 200;

const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;

export function muteFor(
  mutes: readonly EventMute[],
  event: Pick<HomeEvent, "sensorMac" | "kind">,
): EventMute | undefined {
  return mutes.find(
    (mute) => mute.sensorMac === event.sensorMac && mute.kind === event.kind,
  );
}

// An open event that a mute covers, resolved as expected. Others as they
// are: what people already said about an event stands.
export function applyMute(
  event: HomeEvent,
  mutes: readonly EventMute[],
  now: number,
): HomeEvent {
  const mute = muteFor(mutes, event);
  if (!mute || event.status !== "open") return event;
  return {
    ...event,
    status: "resolved",
    resolvedAt: now,
    expected: true,
    ...(mute.cause && !event.cause ? { cause: mute.cause } : {}),
  };
}

// The list after the admin's change, or a sentence that says why not.
export function changeMutes(
  mutes: readonly EventMute[],
  change: unknown,
): EventMute[] | string {
  if (typeof change !== "object" || change === null) return "Nothing to change";
  const { sensorMac, kind, muted, cause } = change as Record<string, unknown>;
  const mac = typeof sensorMac === "string" ? sensorMac.toLowerCase() : "";
  if (!MAC.test(mac)) return "Unknown sensor";
  if (kind !== "climate" && kind !== "air") return "Unknown kind of event";
  if (typeof muted !== "boolean") return "Expected or not must be said";
  if (
    cause !== undefined &&
    (typeof cause !== "string" || !causeWords(cause))
  ) {
    return "Unknown cause";
  }
  const others = mutes.filter(
    (mute) => !(mute.sensorMac === mac && mute.kind === kind),
  );
  if (!muted) return others;
  if (others.length >= MAX_MUTES)
    return "Too many kinds of events are expected";
  return [...others, { sensorMac: mac, kind, ...(cause ? { cause } : {}) }];
}
