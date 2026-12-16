import type { NatsConnection } from "@nats-io/transport-node";
import { jetstream } from "@nats-io/jetstream";
import { Kvm } from "@nats-io/kv";
import type { SensorName } from "@ruuvi-home/shared";
import type { SensorNameStore } from "./sensor-store.js";

// Sensor names live in a NATS JetStream key-value bucket, not in Edgewit:
// Edgewit holds only what can be rebuilt by replaying the readings stream,
// and names are typed in by people.

// The part of a NATS KV bucket this store uses.
export interface NameBucket {
  get(key: string): Promise<{ operation: string; value: Uint8Array } | null>;
  put(key: string, value: string): Promise<unknown>;
  delete(key: string): Promise<unknown>;
  keys(): Promise<AsyncIterable<string>>;
}

// KV keys may not hold ":", so a MAC address becomes `aa-bb-cc-dd-ee-ff`.
export function nameKey(sensorMac: string): string {
  return sensorMac.toLowerCase().replace(/:/g, "-");
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

export class SensorNames implements SensorNameStore {
  constructor(
    private readonly bucket: NameBucket,
    private readonly now: () => number = nowSeconds,
  ) {}

  async getSensorNames(): Promise<SensorName[]> {
    const names: SensorName[] = [];
    for await (const key of await this.bucket.keys()) {
      const name = await this.read(key);
      if (name) {
        names.push(name);
      }
    }
    return names.sort((a, b) => a.sensorMac.localeCompare(b.sensorMac));
  }

  // Keeps createdAt from the first time a name was set.
  async setSensorName(sensorMac: string, customName: string): Promise<void> {
    const key = nameKey(sensorMac);
    const now = this.now();
    const createdAt = (await this.read(key))?.createdAt ?? now;
    const name: SensorName = { sensorMac, customName, createdAt, updatedAt: now };
    await this.bucket.put(key, JSON.stringify(name));
  }

  async deleteSensorName(sensorMac: string): Promise<void> {
    await this.bucket.delete(nameKey(sensorMac));
  }

  private async read(key: string): Promise<SensorName | null> {
    const entry = await this.bucket.get(key);
    if (!entry || entry.operation !== "PUT") {
      return null;
    }
    return JSON.parse(Buffer.from(entry.value).toString("utf8")) as SensorName;
  }
}

// Opens the bucket, creating it on first use.
export async function openSensorNames(
  connection: NatsConnection,
  bucket: string,
): Promise<SensorNames> {
  const kv = await new Kvm(jetstream(connection)).create(bucket, {
    history: 5,
  });
  return new SensorNames(kv);
}
