// Keeps at most one reading per sensor per `sampleSeconds`, so years of data
// fit on a small disk. `sampleSeconds` 0 keeps every reading.
//
// A reading with the same timestamp as the last one kept for that sensor is
// kept again: that is a redelivery after a failed write (or the same advert
// from a second gateway), and its deterministic id makes the second write a
// harmless duplicate.

export class Sampler {
  private readonly lastKept = new Map<string, number>();

  constructor(private readonly sampleSeconds: number) {}

  keep(sensorMac: string, timestamp: number): boolean {
    if (this.sampleSeconds <= 0) {
      return true;
    }
    const last = this.lastKept.get(sensorMac);
    if (
      last === undefined ||
      timestamp === last ||
      Math.abs(timestamp - last) >= this.sampleSeconds // also a clock that jumped back
    ) {
      this.lastKept.set(sensorMac, timestamp);
      return true;
    }
    return false;
  }
}
