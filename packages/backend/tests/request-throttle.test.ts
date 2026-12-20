import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequestThrottle } from "../src/web/request-throttle.js";

describe("RequestThrottle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("runs the first request at once", () => {
    const throttle = new RequestThrottle(1000);
    const task = vi.fn();
    throttle.run(task);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("delays a quick second request instead of dropping it", () => {
    const throttle = new RequestThrottle(1000);
    const calls: string[] = [];
    throttle.run(() => calls.push("day"));
    vi.advanceTimersByTime(300);
    throttle.run(() => calls.push("week"));
    expect(calls).toEqual(["day"]);
    vi.advanceTimersByTime(699);
    expect(calls).toEqual(["day"]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(["day", "week"]);
  });

  it("runs only the newest of the requests that waited", () => {
    const throttle = new RequestThrottle(1000);
    const calls: string[] = [];
    throttle.run(() => calls.push("day"));
    throttle.run(() => calls.push("week"));
    throttle.run(() => calls.push("month"));
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual(["day", "month"]);
  });

  it("runs a request after the interval at once", () => {
    const throttle = new RequestThrottle(500);
    const task = vi.fn();
    throttle.run(task);
    vi.advanceTimersByTime(500);
    throttle.run(task);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("never waits with an interval of 0", () => {
    const throttle = new RequestThrottle(0);
    const task = vi.fn();
    throttle.run(task);
    throttle.run(task);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("drops a waiting request on cancel", () => {
    const throttle = new RequestThrottle(1000);
    const task = vi.fn();
    throttle.run(() => {});
    throttle.run(task);
    throttle.cancel();
    vi.advanceTimersByTime(2000);
    expect(task).not.toHaveBeenCalled();
  });
});
