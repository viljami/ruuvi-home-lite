// Runs at most one task per interval. A task asked for inside the interval is
// not dropped: the newest one runs when the interval ends, and any older one
// waiting is replaced by it, so the caller always gets its latest request.
export class RequestThrottle {
  private last = -Infinity;
  private pending: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly minIntervalMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  run(task: () => void): void {
    const wait = this.last + this.minIntervalMs - this.now();
    if (wait <= 0 && !this.timer) {
      this.last = this.now();
      task();
      return;
    }
    this.pending = task;
    this.timer ??= setTimeout(() => {
      this.timer = null;
      const next = this.pending;
      this.pending = null;
      this.last = this.now();
      next?.();
    }, Math.max(wait, 0));
  }

  cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = null;
    this.pending = null;
  }
}
