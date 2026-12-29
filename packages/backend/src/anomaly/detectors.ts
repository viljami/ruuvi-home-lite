import type { EventKind } from "@ruuvi-home/shared";
import type { EdgewitResponse } from "../edgewit/client.js";

// The anomaly detectors Edgewit runs for the home, with OpenSearch's
// anomaly detection API: one that learns each sensor's temperature and
// humidity, and one for each Ruuvi Air's CO2 and fine particles. Every
// sensor gets a model of its own (`category_field`), so a sauna is compared
// with the sauna and not with the fridge.

export interface DetectorClient {
  send(method: string, path: string, body?: unknown): Promise<EdgewitResponse>;
  expect(
    method: string,
    path: string,
    body?: unknown,
    alsoOk?: number[],
  ): Promise<EdgewitResponse>;
}

const API = "/_plugins/_anomaly_detection/detectors";
export const INTERVAL_MINUTES = 10;
// Bump when a definition below changes: the detector is made again.
export const DETECTOR_VERSION = 1;
// How far back a new detector looks once, so the graph has its past.
// Edgewit keeps results for about a month.
export const LOOK_BACK_DAYS = 30;

interface DetectorSpec {
  kind: EventKind;
  name: string;
  features: readonly string[];
  // Only readings that have this field.
  needs?: string;
}

export const DETECTORS: readonly DetectorSpec[] = [
  {
    kind: "climate",
    name: "ruuvi-climate",
    features: ["temperature", "humidity"],
  },
  { kind: "air", name: "ruuvi-air", features: ["co2", "pm25"], needs: "co2" },
];

// Readings from Ruuvi Cloud arrive long after they were measured; a
// detector that watches what comes in would see them as gaps.
export function detectorBody(
  spec: DetectorSpec,
  readingsIndex: string,
): Record<string, unknown> {
  return {
    name: spec.name,
    description: "Ruuvi Home Lite: what is unusual for each sensor",
    time_field: "timestamp",
    indices: [readingsIndex],
    feature_attributes: spec.features.map((field) => ({
      feature_name: field,
      feature_enabled: true,
      aggregation_query: { [field]: { avg: { field } } },
    })),
    filter_query: {
      bool: {
        ...(spec.needs ? { filter: [{ exists: { field: spec.needs } }] } : {}),
        must_not: [{ term: { source: "cloud" } }],
      },
    },
    detection_interval: {
      period: { interval: INTERVAL_MINUTES, unit: "Minutes" },
    },
    window_delay: { period: { interval: 1, unit: "Minutes" } },
    category_field: ["sensorMac"],
  };
}

// Which detector is which, kept in the app's state in NATS.
export type DetectorState = Partial<
  Record<EventKind, { id: string; version: number }>
>;

export interface DetectorStateStore {
  read(): Promise<DetectorState | null>;
  write(state: DetectorState): Promise<void>;
}

export class DetectorKeeper {
  constructor(
    private readonly client: DetectorClient,
    private readonly state: DetectorStateStore,
    private readonly readingsIndex: string,
    private readonly now: () => number = () => Date.now(),
  ) {}

  // Makes sure every detector exists, is this version's and is watching.
  // Returns the ids of those that do, by kind. One that cannot be made yet
  // (no reading has its values) is left for the next call.
  async ensure(): Promise<Partial<Record<EventKind, string>>> {
    const state = (await this.state.read()) ?? {};
    const ids: Partial<Record<EventKind, string>> = {};
    let changed = false;
    for (const spec of DETECTORS) {
      const known = state[spec.kind];
      if (
        known?.version === DETECTOR_VERSION &&
        (await this.watching(known.id))
      ) {
        ids[spec.kind] = known.id;
        continue;
      }
      const id = await this.create(spec);
      if (id) {
        state[spec.kind] = { id, version: DETECTOR_VERSION };
        ids[spec.kind] = id;
      } else {
        delete state[spec.kind];
      }
      changed = true;
    }
    if (changed) await this.state.write(state);
    return ids;
  }

  // True when the detector exists; starts it when it is not running.
  private async watching(id: string): Promise<boolean> {
    const profile = await this.client.send("GET", `${API}/${id}/_profile`);
    if (profile.status === 404) return false;
    const state = String(profile.body?.state ?? "");
    if (state !== "RUNNING" && state !== "INIT") {
      await this.client.expect("POST", `${API}/${id}/_start`);
    }
    return true;
  }

  // Replaces any detector of the same name, starts the new one and has it
  // look at the last weeks once.
  private async create(spec: DetectorSpec): Promise<string | null> {
    await this.removeNamed(spec.name);
    const made = await this.client.send(
      "POST",
      API,
      detectorBody(spec, this.readingsIndex),
    );
    const id = made.body?._id;
    if (made.status >= 300 || typeof id !== "string") {
      // Usually: no reading has these values (a home without a Ruuvi Air).
      return null;
    }
    await this.client.expect("POST", `${API}/${id}/_start`);
    const end = this.now();
    await this.client.send("POST", `${API}/${id}/_start`, {
      start_time: end - LOOK_BACK_DAYS * 86_400_000,
      end_time: end,
    });
    console.log(`Anomaly detector ${spec.name} is watching`);
    return id;
  }

  private async removeNamed(name: string): Promise<void> {
    const found = await this.client.send("POST", `${API}/_search`, {
      size: 100,
      query: { match_all: {} },
    });
    const hits: { _id: string; _source?: { name?: string } }[] =
      found.body?.hits?.hits ?? [];
    for (const hit of hits) {
      if (hit._source?.name !== name) continue;
      await this.client.send("POST", `${API}/${hit._id}/_stop`);
      await this.client.expect("DELETE", `${API}/${hit._id}`, undefined, [404]);
    }
  }
}
