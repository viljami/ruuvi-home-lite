import type { NatsConnection } from "@nats-io/transport-node";
import { jetstream } from "@nats-io/jetstream";
import { Kvm } from "@nats-io/kv";
import type { EventMute, HomeEvent } from "@ruuvi-home/shared";
import { STATE_BUCKET } from "../rollup/rebuild-marker.js";
import type { AlertState, AlertStateStore } from "../alerts/alert-service.js";
import type { EventStore } from "./anomaly-service.js";
import type { MuteStore } from "./event-messages.js";
import type { DetectorState, DetectorStateStore } from "./detectors.js";

// Where the events, the detectors' ids and the alert settings are kept: keys in the app's
// state bucket in NATS, the source of truth for all that Edgewit can lose.

const EVENTS_KEY = "events";
const DETECTORS_KEY = "detectors";
const ALERTS_KEY = "alerts";
const MUTES_KEY = "event-mutes";

export async function openAnomalyState(
  connection: NatsConnection,
  bucket: string = STATE_BUCKET,
): Promise<{
  events: EventStore;
  detectors: DetectorStateStore;
  alerts: AlertStateStore;
  mutes: MuteStore;
}> {
  const kv = await new Kvm(jetstream(connection)).create(bucket);
  const read = async <T>(key: string): Promise<T | null> => {
    const text = (await kv.get(key))?.string();
    return text ? (JSON.parse(text) as T) : null;
  };
  return {
    events: {
      read: async () => (await read<HomeEvent[]>(EVENTS_KEY)) ?? [],
      write: async (events) => {
        await kv.put(EVENTS_KEY, JSON.stringify(events));
      },
    },
    detectors: {
      read: () => read<DetectorState>(DETECTORS_KEY),
      write: async (state) => {
        await kv.put(DETECTORS_KEY, JSON.stringify(state));
      },
    },
    mutes: {
      read: async () => (await read<EventMute[]>(MUTES_KEY)) ?? [],
      write: async (mutes) => {
        await kv.put(MUTES_KEY, JSON.stringify(mutes));
      },
    },
    alerts: {
      read: () => read<AlertState>(ALERTS_KEY),
      write: async (state) => {
        await kv.put(ALERTS_KEY, JSON.stringify(state));
      },
    },
  };
}
