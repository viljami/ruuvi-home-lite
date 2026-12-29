import type { SensorFacts } from "@ruuvi-home/shared";

// One Edgewit search for the facts sensor health is judged by: what the
// gateway heard of every sensor in the last day, hour by hour. Readings
// copied from Ruuvi Cloud are left out, because they say nothing about how
// well the gateway hears a sensor. Pure functions.

export const HEALTH_WINDOW_SECONDS = 24 * 3600;
const HOUR = 3600;
const MAX_SENSORS = 500;

export function healthQuery(now: number): Record<string, unknown> {
  const field = (name: string) => ({ field: name });
  return {
    size: 0,
    query: {
      bool: {
        filter: [
          {
            range: {
              timestamp: {
                gte: now - HEALTH_WINDOW_SECONDS,
                format: "epoch_second",
              },
            },
          },
        ],
        must_not: [{ term: { source: "cloud" } }],
      },
    },
    aggs: {
      sensors: {
        terms: { field: "sensorMac", size: MAX_SENSORS },
        aggs: {
          lastSeen: { max: field("timestamp") },
          rssi: { avg: field("rssi") },
          hours: {
            date_histogram: { field: "timestamp", fixed_interval: "1h" },
            aggs: {
              // A sensor numbers its measurements: the span of the numbers
              // in an hour is what it sent, the distinct ones what was heard.
              first: { min: field("measurementSequence") },
              last: { max: field("measurementSequence") },
              heard: { cardinality: field("measurementSequence") },
              battery: { avg: field("batteryVoltage") },
              temperature: { avg: field("temperature") },
            },
          },
        },
      },
    },
  };
}

const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

// The share heard in one hour, or null when the numbers cannot tell (no
// sequence numbers, or a single reading).
function hourShare(hour: any): number | null {
  const first = numberOrNull(hour?.first?.value);
  const last = numberOrNull(hour?.last?.value);
  const heard = numberOrNull(hour?.heard?.value);
  if (first === null || last === null || heard === null || last <= first) {
    return null;
  }
  return Math.min(heard / (last - first + 1), 1);
}

// The median hour's share, over the hours from the sensor's first reading
// in the window to now. An hour in which nothing was heard counts as
// nothing; the median shrugs off the odd hour in which the sensor's
// counter started over (a new battery, or past 65535).
function receivedShare(hours: any[], now: number): number | null {
  const withReadings = hours.filter((hour) => hour.doc_count > 0);
  const shares = withReadings.flatMap((hour) => hourShare(hour) ?? []);
  if (shares.length === 0) return null;
  const firstHour = Math.floor(Number(withReadings[0].key) / 1000 / HOUR);
  const hoursUntilNow = Math.floor(now / HOUR) - firstHour + 1;
  const silentHours = Math.max(hoursUntilNow - withReadings.length, 0);
  const share = median([...shares, ...Array(silentHours).fill(0)]);
  return share === null ? null : Math.round(share * 100) / 100;
}

export function parseHealthFacts(body: any, now: number): SensorFacts[] {
  return (body?.aggregations?.sensors?.buckets ?? []).flatMap(
    (sensor: any): SensorFacts[] => {
      const lastSeen = numberOrNull(sensor?.lastSeen?.value);
      if (lastSeen === null) return [];
      const hours: any[] = sensor?.hours?.buckets ?? [];
      const newest = hours.filter((hour) => hour.doc_count > 0).at(-1);
      const rssi = numberOrNull(sensor?.rssi?.value);
      const battery = numberOrNull(newest?.battery?.value);
      const temperature = numberOrNull(newest?.temperature?.value);
      return [
        {
          sensorMac: String(sensor.key),
          lastSeen: Math.floor(lastSeen / 1000),
          temperature:
            temperature === null ? null : Math.round(temperature * 10) / 10,
          batteryVoltage: battery === null ? null : Math.round(battery),
          rssi: rssi === null ? null : Math.round(rssi),
          received: receivedShare(hours, now),
        },
      ];
    },
  );
}
