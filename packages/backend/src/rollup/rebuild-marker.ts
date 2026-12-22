import type { NatsConnection } from "@nats-io/transport-node";
import { jetstream } from "@nats-io/jetstream";
import { Kvm } from "@nats-io/kv";
import type { RebuildMarker } from "./rollup-keeper.js";

// The "rollups need a rebuild" marker, in a NATS key-value bucket of the
// app's own: it must outlive both the app and Edgewit's indices.

export const STATE_BUCKET = "ruuvi_app_state";
const KEY = "rollup-rebuild-pending";

export async function openRebuildMarker(
  connection: NatsConnection,
  bucket: string = STATE_BUCKET,
): Promise<RebuildMarker> {
  const kv = await new Kvm(jetstream(connection)).create(bucket);
  return {
    isSet: async () => (await kv.get(KEY))?.string() === "true",
    set: async (pending) => {
      await kv.put(KEY, String(pending));
    },
  };
}
