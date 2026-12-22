import { mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { dirname } from "path";

// What the importer remembers between runs, in a small JSON file, so full
// history is downloaded once and an interrupted backfill goes on.

export interface ImportState {
  // Per sensor: history from here on (epoch seconds) has been looked at.
  backfilledFrom: Record<string, number>;
  lastDailyAt: number; // epoch seconds
}

export interface StateStore {
  load(): ImportState;
  save(state: ImportState): void;
}

export const emptyState = (): ImportState => ({
  backfilledFrom: {},
  lastDailyAt: 0,
});

export class FileState implements StateStore {
  constructor(private readonly path: string) {}

  // A missing or damaged file starts over, which costs requests, not data.
  load(): ImportState {
    try {
      const saved = JSON.parse(readFileSync(this.path, "utf8"));
      return {
        backfilledFrom: { ...saved.backfilledFrom },
        lastDailyAt: Number(saved.lastDailyAt) || 0,
      };
    } catch {
      return emptyState();
    }
  }

  save(state: ImportState): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(`${this.path}.new`, JSON.stringify(state));
    renameSync(`${this.path}.new`, this.path);
  }
}

// A dry run remembers only while it runs.
export class MemoryState implements StateStore {
  private state = emptyState();
  load(): ImportState {
    return structuredClone(this.state);
  }
  save(state: ImportState): void {
    this.state = structuredClone(state);
  }
}
