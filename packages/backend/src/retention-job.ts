import type { EdgewitStore } from "./edgewit/edgewit-store.js";

// Once a day: create upcoming monthly indices and delete months that fell
// out of the retention window.

const DAY_MS = 24 * 60 * 60 * 1000;

export async function runRetention(
  store: EdgewitStore,
  retentionMonths: number,
): Promise<void> {
  try {
    await store.ensureIndices();
    const deleted = await store.deleteExpiredIndices(retentionMonths);
    if (deleted.length > 0) {
      console.log(`Retention: deleted ${deleted.join(", ")}`);
    }
  } catch (error) {
    console.error("Retention run failed, will retry tomorrow:", String(error));
  }
}

export function scheduleRetention(
  store: EdgewitStore,
  retentionMonths: number,
): NodeJS.Timeout {
  const timer = setInterval(
    () => void runRetention(store, retentionMonths),
    DAY_MS,
  );
  timer.unref();
  return timer;
}
