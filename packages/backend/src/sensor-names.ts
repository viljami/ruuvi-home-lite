import type { NatsConnection } from "@nats-io/transport-node";
import { jetstream } from "@nats-io/jetstream";
import { Kvm } from "@nats-io/kv";
import { nextSensorColor, type SensorName } from "@ruuvi-home/shared";
import type { SensorColorStore } from "./sensor-colors.js";
import type { SensorNameStore } from "./sensor-store.js";

// Sensor names, tags and colours live in a NATS JetStream key-value bucket, not in Edgewit:
// Edgewit holds only what can be rebuilt by replaying the readings stream,
// names are typed in by people, and a sensor keeps its colour for good.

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

export class SensorNames implements SensorNameStore, SensorColorStore {
  // Changes run one at a time: each reads a record and writes it back.
  private queue: Promise<unknown> = Promise.resolve();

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

  // Forgets the name; the sensor keeps its tags and its colour.
  async deleteSensorName(sensorMac: string): Promise<void> {
    await this.change(sensorMac, { customName: "" });
  }

  async setSensorTags(sensorMac: string, tags: string[]): Promise<void> {
    await this.change(sensorMac, { tags });
  }

  async assignColors(sensorMacs: readonly string[]): Promise<boolean> {
    return this.inTurn(async () => {
      const records = await this.getSensorNames();
      const taken = records.flatMap((record) => record.color ?? []);
      const colored = new Set(
        records.filter((r) => r.color).map((r) => nameKey(r.sensorMac)),
      );
      const without = sensorMacs.filter((mac) => !colored.has(nameKey(mac)));
      for (const sensorMac of without) {
        const color = nextSensorColor(taken);
        await this.write(sensorMac, { color });
        taken.push(color);
      }
      return without.length > 0;
    });
  }

  private change(
    sensorMac: string,
    changes: Partial<Pick<SensorName, "customName" | "tags">>,
  ): Promise<void> {
    return this.inTurn(() => this.write(sensorMac, changes));
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  // A record with no name, tags or colour is deleted.
  private async write(
    sensorMac: string,
    changes: Partial<Pick<SensorName, "customName" | "tags" | "color">>,
  ): Promise<void> {
    const key = nameKey(sensorMac);
    const now = this.now();
    const before = await this.read(key);
    const customName = changes.customName ?? before?.customName ?? "";
    const tags = changes.tags ?? before?.tags ?? [];
    const color = before?.color ?? changes.color;
    if (customName === "" && tags.length === 0 && !color) {
      await this.bucket.delete(key);
      return;
    }
    const name: SensorName = {
      sensorMac,
      customName,
      ...(tags.length > 0 ? { tags } : {}),
      ...(color ? { color } : {}),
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
