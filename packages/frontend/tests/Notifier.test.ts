import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Alert } from "@ruuvi-home/shared";
import { Notifier, type NotifierHost } from "../src/utils/Notifier.js";

const alert = (key: string): Alert => ({
  key,
  title: `Title ${key}`,
  body: `Body ${key}`,
  link: `#/event/${key}`,
});

function host(over: Partial<NotifierHost> = {}): NotifierHost & {
  shown: Alert[];
  saved: Map<string, string>;
} {
  const saved = new Map<string, string>();
  const shown: Alert[] = [];
  return {
    shown,
    saved,
    supported: true,
    permission: () => "granted",
    askPermission: async () => "granted",
    show: (one) => shown.push(one),
    read: (key) => saved.get(key) ?? null,
    write: (key, value) => void saved.set(key, value),
    now: () => 1000,
    ...over,
  };
}

describe("Notifier", () => {
  let h: ReturnType<typeof host>;
  beforeEach(() => {
    h = host();
  });

  it("is off until someone turns it on", () => {
    const notifier = new Notifier(h);
    expect(notifier.enabled).toBe(false);
    notifier.update("events", [alert("a")]);
    expect(h.shown).toEqual([]);
  });

  it("asks for permission, and tells only what is new after that", async () => {
    const notifier = new Notifier(h);
    notifier.update("events", [alert("a")]);
    expect(await notifier.enable()).toBe(true);
    notifier.update("events", [alert("a")]);
    expect(h.shown).toEqual([]);
    notifier.update("events", [alert("a"), alert("b")]);
    expect(h.shown).toEqual([alert("b")]);
  });

  it("stays off when the browser says no", async () => {
    h = host({ askPermission: async () => "denied" });
    const notifier = new Notifier(h);
    expect(await notifier.enable()).toBe(false);
    expect(notifier.enabled).toBe(false);
  });

  it("remembers over a reload what it has told", async () => {
    const first = new Notifier(h);
    await first.enable();
    first.update("health", [alert("x")]);
    expect(h.shown).toHaveLength(1);

    const reloaded = new Notifier(h);
    expect(reloaded.enabled).toBe(true);
    reloaded.update("health", [alert("x")]);
    expect(h.shown).toHaveLength(1);
  });

  it("keeps events and health problems apart", async () => {
    const notifier = new Notifier(h);
    await notifier.enable();
    notifier.update("events", [alert("a")]);
    notifier.update("health", []);
    notifier.update("events", [alert("a")]);
    expect(h.shown).toEqual([alert("a")]);
  });

  it("is off again when turned off, or when permission was taken away", async () => {
    const notifier = new Notifier(h);
    await notifier.enable();
    notifier.disable();
    notifier.update("events", [alert("a")]);
    expect(h.shown).toEqual([]);

    const revoked = host({ permission: () => "denied" });
    revoked.saved.set("ruuvi-notify", "on");
    expect(new Notifier(revoked).enabled).toBe(false);
  });

  it("cannot be turned on where the browser has no notifications", async () => {
    const notifier = new Notifier(host({ supported: false }));
    expect(notifier.supported).toBe(false);
    expect(await notifier.enable()).toBe(false);
  });

  it("survives a browser that refuses to show one", async () => {
    h = host({
      show: vi.fn(() => {
        throw new Error("no");
      }),
    });
    const notifier = new Notifier(h);
    await notifier.enable();
    expect(() => notifier.update("events", [alert("a")])).not.toThrow();
  });
});
