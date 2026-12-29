// What may be wrong with a sensor or with the gateway that hears it, worked
// out from facts about its recent readings. Pure functions: the backend
// gathers the facts (health/), the dashboard shows the result.

export type HealthIssueKind =
  | "silent" // no readings for a while
  | "battery-low"
  | "weak-signal" // the gateway barely hears it
  | "rare-readings"; // the gateway misses most of what it sends

export interface HealthIssue {
  kind: HealthIssueKind;
  // What is wrong, and what to do about it, in a sentence each.
  title: string;
  advice: string;
}

// One sensor's last day, as far as it is known. Null where the sensor sends
// no such value or nothing was heard.
export interface SensorFacts {
  sensorMac: string;
  lastSeen: number; // epoch seconds of its newest reading
  temperature: number | null; // °C, the latest hour's average
  batteryVoltage: number | null; // mV, the latest hour's average
  rssi: number | null; // dBm, the day's average at the gateway
  // Share of what the sensor sent that the gateway heard, 0 to 1.
  received: number | null;
}

export interface SensorHealth extends SensorFacts {
  issues: HealthIssue[];
}

export interface HealthReport {
  generatedAt: number; // epoch seconds
  // Set when every sensor fell silent together: the gateway, not the sensors.
  gatewaySilentSince: number | null;
  sensors: SensorHealth[];
}

export const SILENT_SECONDS = 30 * 60;
export const WEAK_SIGNAL_DBM = -85;
export const RARE_SHARE = 0.5;
// Sensors that stopped within this many seconds of each other stopped
// together.
const TOGETHER_SECONDS = 5 * 60;

// A healthy coin cell's voltage sags in the cold, so the limit follows the
// temperature: 2.5 V indoors, 2.3 V below freezing, 2.0 V from -20 °C down.
export function batteryLowLimit(temperature: number | null): number {
  if (temperature !== null && temperature <= -20) return 2000;
  if (temperature !== null && temperature < 0) return 2300;
  return 2500;
}

export function isBatteryLow(
  batteryVoltage: number | null,
  temperature: number | null,
): boolean {
  return (
    batteryVoltage !== null && batteryVoltage < batteryLowLimit(temperature)
  );
}

// "3 h", "2 days": how long ago, in the largest unit that fits.
export function roughDuration(seconds: number): string {
  if (seconds < 3600) return `${Math.max(Math.round(seconds / 60), 1)} min`;
  if (seconds < 2 * 86_400) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86_400)} days`;
}

const PLACEMENT =
  "Move the gateway or the sensor closer to each other. Walls, metal and water (a fridge, a sauna stove, a boiler) weaken the signal.";

export function sensorIssues(
  facts: SensorFacts,
  now: number,
  gatewaySilent: boolean,
): HealthIssue[] {
  const issues: HealthIssue[] = [];
  const quiet = now - facts.lastSeen;
  const batteryLow = isBatteryLow(facts.batteryVoltage, facts.temperature);
  if (quiet > SILENT_SECONDS && !gatewaySilent) {
    issues.push({
      kind: "silent",
      title: `No readings for ${roughDuration(quiet)}`,
      advice: batteryLow
        ? "Its battery was low: replace the battery."
        : "Check that it has power and is within reach of the gateway.",
    });
  }
  if (batteryLow) {
    issues.push({
      kind: "battery-low",
      title: `Battery low (${((facts.batteryVoltage ?? 0) / 1000).toFixed(2)} V)`,
      advice: "Replace the battery soon.",
    });
  }
  const weak = facts.rssi !== null && facts.rssi < WEAK_SIGNAL_DBM;
  const rare = facts.received !== null && facts.received < RARE_SHARE;
  if (quiet > SILENT_SECONDS) {
    // Silence is the news; how well it was heard before is not.
  } else if (rare) {
    issues.push({
      kind: "rare-readings",
      title: `The gateway hears only ${Math.round((facts.received ?? 0) * 100)} % of its readings`,
      advice: PLACEMENT,
    });
  } else if (weak) {
    issues.push({
      kind: "weak-signal",
      title: `Weak signal (${Math.round(facts.rssi ?? 0)} dBm)`,
      advice: PLACEMENT,
    });
  }
  return issues;
}

// When every sensor (at least two) is silent and they stopped together, the
// gateway is what stopped: the time the last of them was heard. Else null.
export function gatewaySilentSince(
  facts: SensorFacts[],
  now: number,
): number | null {
  if (facts.length < 2) return null;
  const seen = facts.map((sensor) => sensor.lastSeen);
  const newest = Math.max(...seen);
  if (now - newest <= SILENT_SECONDS) return null;
  // Sensors that were already silent before do not count against it.
  const stoppedTogether = seen.filter(
    (time) => newest - time <= TOGETHER_SECONDS,
  ).length;
  return stoppedTogether >= 2 ? newest : null;
}

export function healthReport(facts: SensorFacts[], now: number): HealthReport {
  const since = gatewaySilentSince(facts, now);
  return {
    generatedAt: now,
    gatewaySilentSince: since,
    sensors: facts
      .map((sensor) => ({
        ...sensor,
        // A sensor that went quiet with the gateway is not itself at fault.
        issues: sensorIssues(
          sensor,
          now,
          since !== null && since - sensor.lastSeen <= TOGETHER_SECONDS,
        ),
      }))
      .sort((a, b) => a.sensorMac.localeCompare(b.sensorMac)),
  };
}

// Signal strength in words, for people who do not think in dBm.
export function signalWords(rssi: number): string {
  if (rssi >= -70) return "strong";
  if (rssi >= WEAK_SIGNAL_DBM) return "fair";
  return "weak";
}
