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

  // Keeps createdAt from the first time a name was set, and the tags.
  async setSensorName(sensorMac: string, customName: string): Promise<void> {
    await this.change(sensorMac, { customName });
  }

  // Forgets the name; a sensor with tags keeps its record for them.
  async deleteSensorName(sensorMac: string): Promise<void> {
    await this.change(sensorMac, { customName: "" });
  }

  async setSensorTags(sensorMac: string, tags: string[]): Promise<void> {
    await this.change(sensorMac, { tags });
  }

  // A record with neither a name nor tags is deleted.
  private async change(
    sensorMac: string,
    changes: Partial<Pick<SensorName, "customName" | "tags">>,
  ): Promise<void> {
    const key = nameKey(sensorMac);
    const now = this.now();
    const before = await this.read(key);
    const customName = changes.customName ?? before?.customName ?? "";
    const tags = changes.tags ?? before?.tags ?? [];
    if (customName === "" && tags.length === 0) {
      await this.bucket.delete(key);
      return;
    }
    const name: SensorName = {
      sensorMac,
      customName,
      ...(tags.length > 0 ? { tags } : {}),
      createdAt: before?.createdAt ?? now,
      updatedAt: now,
    };
    await this.bucket.put(key, JSON.stringify(name));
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
