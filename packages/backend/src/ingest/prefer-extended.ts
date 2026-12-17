import type { RuuviDataFormat } from "../ruuvi-decoder.js";

// A Ruuvi Air advertises every measurement twice: data format 6 for older
// receivers and E1, an extended advertisement with more fields. Ruuvi's
// documentation says to discard format 6 from a sensor whose E1 is heard.
// A gateway without extended advertising hears only format 6, so format 6
// is kept for a sensor until its E1 shows up, and again once its E1 has
// been missing for a while.
export const E1_MEMORY_SECONDS = 600;

export class PreferExtended {
  // Per sensor: the reading time of its newest E1 advertisement.
  private readonly newestE1 = new Map<string, number>();

  constructor(private readonly memorySeconds = E1_MEMORY_SECONDS) {}

  // False for a format 6 reading of a sensor that sends E1.
  keep(
    sensorMac: string,
    dataFormat: RuuviDataFormat,
    timestamp: number,
  ): boolean {
    const newest = this.newestE1.get(sensorMac);
    if (dataFormat === 0xe1) {
      this.newestE1.set(sensorMac, Math.max(newest ?? timestamp, timestamp));
      return true;
    }
    if (dataFormat !== 6 || newest === undefined) {
      return true;
    }
    return Math.abs(timestamp - newest) > this.memorySeconds;
  }
}
