// Client for the Ruuvi Cloud user API (docs.ruuvi.com, "User API"): the
// account's sensors and their stored measurements. Read only.

export const RUUVI_CLOUD_URL = "https://network.ruuvi.com";
const REQUEST_TIMEOUT_MS = 60_000;
// The API's own cap for one request.
export const MAX_MEASUREMENTS = 144_000;

export interface CloudMeasurement {
  timestamp: number; // epoch seconds
  data: string; // the raw BLE advertisement as hex, as the gateway sends it
  gwmac?: string;
  rssi?: number;
}

export interface CloudHistory {
  measurements: CloudMeasurement[];
  maxHistoryDays: number | null; // from the owner's subscription
}

export type CloudFailure = "unauthorized" | "throttled" | "unavailable";

export class CloudError extends Error {
  constructor(
    readonly kind: CloudFailure,
    message: string,
  ) {
    super(message);
    this.name = "CloudError";
  }
}

const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/i;

function isMeasurement(value: any): value is CloudMeasurement {
  return (
    Number.isInteger(value?.timestamp) &&
    value.timestamp > 0 &&
    typeof value.data === "string"
  );
}

export class RuuviCloudClient {
  constructor(
    private readonly token: string,
    private readonly baseUrl: string = RUUVI_CLOUD_URL,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  // The sensors the account owns, as lowercase MAC addresses.
  async sensors(): Promise<string[]> {
    const data = await this.get("/sensors-dense", {});
    if (!Array.isArray(data?.sensors)) {
      throw new CloudError("unavailable", "The sensor list has no sensors");
    }
    return data.sensors
      .map((entry: any) => entry?.sensor)
      .filter((mac: unknown) => typeof mac === "string" && MAC.test(mac))
      .map((mac: string) => mac.toLowerCase());
  }

  // The account's history length for a sensor, from its newest measurement.
  async historyDays(sensorMac: string): Promise<number> {
    const history = await this.history(sensorMac, null, null, 1);
    return history.maxHistoryDays ?? 0;
  }

  // Measurements in [from, to), oldest first.
  async history(
    sensorMac: string,
    from: number | null,
    to: number | null,
    limit: number = MAX_MEASUREMENTS,
  ): Promise<CloudHistory> {
    const data = await this.get("/get", {
      sensor: sensorMac.toUpperCase(),
      ...(from === null ? {} : { since: String(from) }),
      ...(to === null ? {} : { until: String(to) }),
      limit: String(limit),
      sort: limit === 1 ? "desc" : "asc",
      mode: "mixed",
    });
    if (!Array.isArray(data?.measurements)) {
      throw new CloudError("unavailable", "The history has no measurements");
    }
    return {
      measurements: data.measurements.filter(isMeasurement),
      maxHistoryDays:
        typeof data.maxHistoryDays === "number" ? data.maxHistoryDays : null,
    };
  }

  private async get(
    path: string,
    query: Record<string, string>,
  ): Promise<any> {
    const url = `${this.baseUrl}${path}?${new URLSearchParams(query)}`;
    let response: Response;
    let body: any;
    try {
      response = await this.fetchImpl(url, {
        headers: { authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      body = await response.json().catch(() => null);
    } catch (error) {
      throw new CloudError("unavailable", `${path}: ${String(error)}`);
    }
    const reason = `${path} answered ${response.status} ${body?.code ?? ""}`;
    if (response.status === 401) {
      throw new CloudError("unauthorized", reason);
    }
    if (response.status === 429 || body?.code === "ER_THROTTLED") {
      throw new CloudError("throttled", reason);
    }
    if (!response.ok || body?.result !== "success") {
      throw new CloudError("unavailable", reason);
    }
    return body.data;
  }
}
