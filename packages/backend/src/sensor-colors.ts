// Gives every sensor its colour the first time it is heard. The colour is
// stored with the sensor's name and tags, and is never changed after that.

export interface SensorColorStore {
  // Gives a stored colour to those that have none; says if any had none.
  assignColors(sensorMacs: readonly string[]): Promise<boolean>;
}

export class SensorColors {
  // The sensors known to have a colour, or being given one.
  private readonly settled = new Set<string>();

  constructor(
    private readonly store: SensorColorStore,
    private readonly onAssigned: () => Promise<void> | void,
  ) {}

  // Cheap for sensors seen before, so it can be called for every reading.
  // After a failure the sensor's next reading tries again.
  async ensure(sensorMacs: readonly string[]): Promise<void> {
    const fresh = [...new Set(sensorMacs.map((mac) => mac.toLowerCase()))]
      .filter((mac) => !this.settled.has(mac))
      .sort();
    if (fresh.length === 0) return;
    fresh.forEach((mac) => this.settled.add(mac));
    try {
      if (await this.store.assignColors(fresh)) await this.onAssigned();
    } catch (error) {
      fresh.forEach((mac) => this.settled.delete(mac));
      console.error("Failed to give sensors a colour:", String(error));
    }
  }
}
