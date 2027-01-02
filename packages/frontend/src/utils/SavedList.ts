// A list of words remembered in this browser, so a choice made on one
// device outlives a page refresh and does not change the other devices.
export class SavedList {
  constructor(private readonly key: string) {}

  // Null when nothing usable is saved, unlike a saved empty list.
  read(): string[] | null {
    try {
      const value: unknown = JSON.parse(
        window.localStorage.getItem(this.key) ?? "null",
      );
      return Array.isArray(value) && value.every((v) => typeof v === "string")
        ? value
        : null;
    } catch {
      return null;
    }
  }

  write(values: readonly string[]): void {
    try {
      window.localStorage.setItem(this.key, JSON.stringify(values));
    } catch {
      // Storage is refused or full: the choice lasts until a refresh.
    }
  }
}
