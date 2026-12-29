import { describe, expect, it, vi } from "vitest";
import { Router, parseRoute, routeHash } from "../src/utils/Router.js";

describe("page addresses", () => {
  it.each([
    ["#/sensor/aa%3Abb", { name: "sensor", param: "aa:bb" }],
    ["#/sensor/aa:bb", { name: "sensor", param: "aa:bb" }],
    ["#/heating", { name: "heating", param: null }],
    ["", null],
    ["#", null],
    ["#/Sensor/x", null],
    ["#/sensor/a/b", null],
    ["#/sensor/%E0%A4%A", null],
  ])("reads %j", (hash, route) => {
    expect(parseRoute(hash)).toEqual(route);
  });

  it("writes an address it can read back", () => {
    expect(parseRoute(routeHash("sensor", "aa:bb"))).toEqual({
      name: "sensor",
      param: "aa:bb",
    });
    expect(routeHash("heating")).toBe("#/heating");
  });
});

// A window with an address bar and a back button, and nothing else.
function fakeWindow(hash = "") {
  const listeners: Record<string, (() => void)[]> = {};
  const emit = (type: string) => listeners[type]?.forEach((l) => l());
  const stack = [hash];
  const location = {
    pathname: "/",
    search: "",
    get hash() {
      return stack.at(-1)!;
    },
    set hash(value: string) {
      stack.push(value);
      emit("hashchange");
    },
  };
  const history = {
    back: () => {
      stack.pop();
      emit("popstate");
      emit("hashchange");
    },
    replaceState: (_state: unknown, _title: string, url: string) => {
      stack[stack.length - 1] = url.includes("#")
        ? url.slice(url.indexOf("#"))
        : "";
    },
  };
  return {
    location,
    history,
    stack,
    addEventListener: (type: string, listener: () => void) =>
      (listeners[type] ??= []).push(listener),
  };
}

describe("Router", () => {
  const router = (hash = "") => {
    const win = fakeWindow(hash);
    const onChange = vi.fn();
    return { win, onChange, router: new Router(onChange, win as never) };
  };

  it("opens a page by changing the address, and goes back to close it", () => {
    const { win, onChange, router: r } = router();
    r.open("sensor", "aa:bb");
    expect(win.location.hash).toBe("#/sensor/aa%3Abb");
    expect(onChange).toHaveBeenLastCalledWith({
      name: "sensor",
      param: "aa:bb",
    });
    r.open("sensor", "aa:bb");
    expect(win.stack).toHaveLength(2);
    r.close();
    expect(win.stack).toEqual([""]);
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("shows a page whose address was opened directly, and can close it", () => {
    const { win, onChange, router: r } = router("#/heating");
    r.start();
    expect(onChange).toHaveBeenLastCalledWith({ name: "heating", param: null });
    r.close();
    expect(win.stack).toEqual([""]);
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("follows the browser's own back button", () => {
    const { win, onChange, router: r } = router();
    r.open("heating");
    win.history.back();
    expect(onChange).toHaveBeenLastCalledWith(null);
    // Nothing of the app's is left to go back to.
    r.close();
    expect(win.stack).toEqual([""]);
  });

  it("does nothing at start on the dashboard's own address", () => {
    const { onChange, router: r } = router();
    r.start();
    expect(onChange).not.toHaveBeenCalled();
  });
});
