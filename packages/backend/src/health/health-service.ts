import {
  healthReport,
  type HealthReport,
  type SensorFacts,
  type SensorHealthMessage,
} from "@ruuvi-home/shared";

// Keeps a current health report (see shared/health) and tells when what is
// wrong has changed. The facts come from Edgewit; a sensor that has been
// silent for longer than the facts reach back is still known from the
// dashboard's own list of sensors.

export const HEALTH_INTERVAL_MS = 60_000;

export interface HealthSource {
  // What the gateway heard in the last day.
  healthFacts(now: number): Promise<SensorFacts[]>;
  // Every sensor within retention, with the time of its newest reading.
  getLatestSensorReadings(): Promise<
    { sensorMac: string; timestamp: number; temperature: number }[]
  >;
}

// What is wrong, without the numbers that change all the time.
export function issueKey(report: HealthReport): string {
  return JSON.stringify([
    report.gatewaySilentSince,
    report.sensors.map((sensor) => [
      sensor.sensorMac,
      sensor.issues.map((issue) => issue.kind),
    ]),
  ]);
}

export function sensorHealthMessage(
  report: HealthReport,
  backfill: { state: string; percent: number },
): SensorHealthMessage {
  return {
    type: "sensorHealth",
    data: report,
    ...(backfill.state === "running"
      ? { historyUpdatePercent: backfill.percent }
      : {}),
  };
}

export class HealthService {
  private report: HealthReport | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<HealthReport | null> | null = null;

  constructor(
    private readonly source: HealthSource,
    private readonly onChange: (report: HealthReport) => void = () => {},
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  start(intervalMs: number = HEALTH_INTERVAL_MS): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // The newest report; works one out when there is none yet.
  async current(): Promise<HealthReport | null> {
    return this.report ?? this.refresh();
  }

  // One at a time. A failure keeps the previous report.
  refresh(): Promise<HealthReport | null> {
    this.running ??= this.build()
      .catch((error) => {
        console.warn("Sensor health check failed:", String(error));
        return this.report;
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async build(): Promise<HealthReport> {
    const now = this.now();
    const [facts, latest] = await Promise.all([
      this.source.healthFacts(now),
      this.source.getLatestSensorReadings(),
    ]);
    const known = new Set(facts.map((sensor) => sensor.sensorMac));
    const longSilent = latest
      .filter((reading) => !known.has(reading.sensorMac))
      .map((reading): SensorFacts => ({
        sensorMac: reading.sensorMac,
        lastSeen: reading.timestamp,
        temperature: reading.temperature,
        batteryVoltage: null,
        rssi: null,
        received: null,
      }));
    const report = healthReport([...facts, ...longSilent], now);
    const changed =
      this.report === null || issueKey(this.report) !== issueKey(report);
    this.report = report;
    if (changed) this.onChange(report);
    return report;
  }
}
