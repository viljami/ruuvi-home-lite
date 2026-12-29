import { freshAlerts, type Alert } from "@ruuvi-home/shared";

// Browser notifications for what is new, on this device, while the
// dashboard is open in a tab. Off until someone turns it on. What has been
// told is remembered in the browser, so a reload does not tell it again.

type Source = "events" | "health";
type Permission = "default" | "granted" | "denied";

// What the browser offers, so the logic can be tested without one.
export interface NotifierHost {
  supported: boolean;
  permission(): Permission;
  askPermission(): Promise<Permission>;
  show(alert: Alert): void;
  read(key: string): string | null;
  write(key: string, value: string): void;
  now(): number; // seconds
}

const ENABLED_KEY = "ruuvi-notify";
const SENT_KEY = "ruuvi-notified";

export function browserHost(win: Window = window): NotifierHost {
  // Browsers offer notifications only to pages on https or localhost.
  const supported = "Notification" in win && win.isSecureContext;
  const storage = (): Storage | null => {
    try {
      return win.localStorage;
    } catch {
      return null;
    }
  };
  return {
    supported,
    permission: () => (supported ? Notification.permission : "denied"),
    askPermission: () =>
      supported ? Notification.requestPermission() : Promise.resolve("denied"),
    show: (alert) => {
      const notification = new Notification(alert.title, {
        body: alert.body,
        tag: alert.key,
      });
      notification.onclick = () => {
        win.focus();
        win.location.hash = alert.link;
        notification.close();
      };
    },
    read: (key) => storage()?.getItem(key) ?? null,
    write: (key, value) => {
      try {
        storage()?.setItem(key, value);
      } catch {
        // Private browsing: it is told again after a reload.
      }
    },
    now: () => Math.floor(Date.now() / 1000),
  };
}

export class Notifier {
  private readonly current = new Map<Source, readonly Alert[]>();

  constructor(private readonly host: NotifierHost = browserHost()) {}

  get supported(): boolean {
    return this.host.supported;
  }

  get enabled(): boolean {
    return (
      this.host.supported &&
      this.host.read(ENABLED_KEY) === "on" &&
      this.host.permission() === "granted"
    );
  }

  // Asks the browser; true when notifications are on now. What is wrong
  // already is not told: it is on the screen.
  async enable(): Promise<boolean> {
    if (!this.host.supported) return false;
    if ((await this.host.askPermission()) !== "granted") return false;
    this.host.write(ENABLED_KEY, "on");
    for (const [source, alerts] of this.current)
      this.tell(source, alerts, false);
    return true;
  }

  disable(): void {
    this.host.write(ENABLED_KEY, "off");
  }

  // The alerts of one source as they are now.
  update(source: Source, alerts: readonly Alert[]): void {
    this.current.set(source, alerts);
    if (this.enabled) this.tell(source, alerts, true);
  }

  private tell(source: Source, alerts: readonly Alert[], show: boolean): void {
    const all = this.sent();
    const { fresh, sent } = freshAlerts(
      alerts,
      all[source] ?? {},
      this.host.now(),
    );
    const next = JSON.stringify({ ...all, [source]: sent });
    if (next !== JSON.stringify(all)) this.host.write(SENT_KEY, next);
    if (!show) return;
    for (const alert of fresh) {
      try {
        this.host.show(alert);
      } catch (error) {
        console.warn("Could not show a notification:", error);
      }
    }
  }

  private sent(): Partial<Record<Source, Record<string, number>>> {
    try {
      const value: unknown = JSON.parse(this.host.read(SENT_KEY) ?? "{}");
      return typeof value === "object" && value !== null ? value : {};
    } catch {
      return {};
    }
  }
}
