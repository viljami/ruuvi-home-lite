import {
  eventAlerts,
  eventTitle,
  healthAlerts,
  muteFor,
  type AirHistoryMessage,
  type ClientMessage,
  type EventMute,
  type HeatingReport,
  type HomeEvent,
  type SensorHealth,
  type SensorHealthMessage,
} from "@ruuvi-home/shared";
import { airSection, hasAir } from "./components/AirSection/AirSection.js";
import { eventEditSection } from "./components/EventPage/EventEdit.js";
import {
  eventsSection,
  openEventCount,
  renderEventPage,
  renderEventsPage,
} from "./components/EventPage/EventPage.js";
import {
  healthSection,
  problemCount,
  renderHealthPage,
} from "./components/HealthPage/HealthPage.js";
import { renderHeatingPage } from "./components/HeatingPage/HeatingPage.js";
import {
  renderSensorPage,
  sensorPageTitle,
  type PageReading,
} from "./components/SensorPage/SensorPage.js";
import {
  renderSettingsPage,
  type MailSettings,
} from "./components/SettingsPage/SettingsPage.js";
import { Notifier } from "./utils/Notifier.js";
import { Pages, type PageView } from "./utils/Pages.js";
import { appVersion } from "./utils/Version.js";

// The pages that open over the dashboard, built from the app's state: a
// sensor's page, the health page, the events and the settings. The
// dashboard itself stays main.ts's.

export interface AppPagesDeps {
  // The app's own maps, read when a page is drawn (keys: lowercase MAC).
  names: ReadonlyMap<string, string>;
  tags: ReadonlyMap<string, string[]>;
  readings: ReadonlyMap<string, PageReading>;
  admin: () => { isAdmin: boolean; token: string };
  send: (message: ClientMessage) => void;
  signIn: (password: string) => void;
  signOut: () => void;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);
// A sensor's week of air quality is asked for again after this long.
const AIR_HISTORY_SECONDS = 300;
const HEATING_SECONDS = 600;

export class AppPages {
  private readonly pages = new Pages();
  private health: SensorHealthMessage | null = null;
  private readonly airHistory = new Map<string, AirHistoryMessage>();
  private readonly airAsked = new Map<string, number>();
  private events: HomeEvent[] = [];
  private muted: EventMute[] = [];
  private mail: MailSettings | null = null;
  private savingEmail = false;
  private namesKnown = false;
  private heating: HeatingReport | null | undefined = undefined;
  private heatingAsked = 0;
  private eventsKnown = false;

  constructor(
    private readonly deps: AppPagesDeps,
    private readonly notifier: Notifier = new Notifier(),
  ) {}

  start(): void {
    this.pages.register("sensor", (mac) =>
      mac ? this.sensorPage(mac.toLowerCase()) : null,
    );
    this.pages.register("health", () => this.healthPage());
    this.pages.register("events", () => this.eventsPage());
    this.pages.register("event", (id) => (id ? this.eventPage(id) : null));
    this.pages.register("settings", () => this.settingsPage());
    this.pages.register("heating", () => this.heatingPage());
    document
      .getElementById("heating-btn")
      ?.addEventListener("click", () => this.open("heating"));
    document
      .getElementById("health-btn")
      ?.addEventListener("click", () => this.open("health"));
    document
      .getElementById("events-btn")
      ?.addEventListener("click", () => this.open("events"));
    this.pages.start();
  }

  open(name: string, param?: string): void {
    this.pages.open(name, param);
  }

  // Call when anything a page shows has changed.
  refresh(): void {
    this.pages.refresh();
  }

  setHealth(message: SensorHealthMessage): void {
    this.health = message;
    this.notify();
    this.showHealthButton();
    this.refresh();
  }

  setEvents(events: HomeEvent[], muted: EventMute[] = []): void {
    this.events = events;
    this.muted = muted;
    this.eventsKnown = true;
    this.notify();
    const button = document.getElementById("events-btn");
    if (button) {
      const count = openEventCount(events, nowSeconds());
      button.hidden = count === 0;
      button.textContent = `◆ ${count}`;
      button.setAttribute(
        "aria-label",
        `Unusual readings: ${count} open event${count === 1 ? "" : "s"}`,
      );
    }
    this.refresh();
  }

  // Call once the sensors' names have arrived: a notification names the
  // sensor, so none is shown before.
  namesLoaded(): void {
    this.namesKnown = true;
    // The heating page compares rooms with the weather: its button is
    // there once a sensor is tagged outdoor. Tags changed: ask again.
    const button = document.getElementById("heating-btn");
    if (button) {
      button.hidden = ![...this.deps.tags.values()].some((tags) =>
        tags.includes("outdoor"),
      );
    }
    this.heatingAsked = 0;
    if (this.pages.isOpen) this.refresh();
    this.notify();
  }

  private notify(): void {
    if (!this.namesKnown) return;
    const { names } = this.deps;
    if (this.health) {
      this.notifier.update("health", healthAlerts(this.health.data, names));
    }
    if (this.eventsKnown) {
      this.notifier.update(
        "events",
        eventAlerts(this.events, names, nowSeconds()),
      );
    }
  }

  private eventRowOptions() {
    return {
      nameOf: (mac: string) => this.displayName(mac),
      onOpen: (id: string) => this.open("event", id),
    };
  }

  private eventsPage(): PageView {
    return {
      title: "Unusual readings",
      content: renderEventsPage(this.events, this.eventRowOptions()),
    };
  }

  private eventPage(id: string): PageView | null {
    const event = this.events.find((candidate) => candidate.id === id);
    if (!event) return null;
    const { isAdmin, token } = this.deps.admin();
    return {
      title: eventTitle(event),
      content: renderEventPage({
        event,
        sensorName: this.displayName(event.sensorMac),
        onOpenSensor: (mac) => this.open("sensor", mac),
        sections: [
          eventEditSection({
            event,
            isAdmin,
            onEdit: (edit) =>
              this.deps.send({
                type: "updateEvent",
                id,
                adminToken: token,
                ...edit,
              }),
            expected: muteFor(this.muted, event) !== undefined,
            onExpect: (muted) =>
              this.deps.send({
                type: "setEventMute",
                adminToken: token,
                sensorMac: event.sensorMac,
                kind: event.kind,
                muted,
                ...(event.cause ? { cause: event.cause } : {}),
              }),
          }),
        ].filter((element) => element !== null),
      }),
    };
  }

  setHeating(report: HeatingReport | null): void {
    this.heating = report;
    this.refresh();
  }

  // Asks the server for the report when the one here is old.
  private heatingPage(): PageView {
    if (nowSeconds() - this.heatingAsked > HEATING_SECONDS) {
      this.heatingAsked = nowSeconds();
      this.deps.send({ type: "getHeating" });
    }
    return {
      title: "Heating",
      content: renderHeatingPage({
        report: this.heating,
        nameOf: (mac) => this.displayName(mac),
        onOpenSensor: (mac) => this.open("sensor", mac),
      }),
    };
  }

  // Where alerts are mailed, as the server told the admin. Null on sign-out.
  setMailSettings(mail: MailSettings | null): void {
    this.mail = mail;
    if (this.savingEmail && mail) {
      this.say(
        mail.email
          ? `Saved. A test mail was sent to ${mail.email}.`
          : "Saved. No alerts are mailed.",
      );
    }
    this.refresh();
  }

  // What the server said about the last thing done, on the open page.
  say(message: string): void {
    this.savingEmail = false;
    if (!this.pages.say(message)) console.warn(message);
  }

  private settingsPage(): PageView {
    const { isAdmin, token } = this.deps.admin();
    return {
      title: "Settings",
      content: renderSettingsPage({
        isAdmin,
        onSignIn: this.deps.signIn,
        onSignOut: this.deps.signOut,
        browser: {
          supported: this.notifier.supported,
          enabled: this.notifier.enabled,
        },
        onBrowser: (on) => {
          if (on) void this.notifier.enable().then(() => this.refresh());
          else this.notifier.disable();
          this.refresh();
        },
        mail: this.mail,
        version: appVersion,
        onEmail: (email) => {
          this.pages.say("Saving…");
          this.savingEmail = true;
          this.deps.send({ type: "setAlertEmail", adminToken: token, email });
        },
      }),
    };
  }

  setAirHistory(message: AirHistoryMessage): void {
    this.airHistory.set(message.sensorMac, message);
    this.refresh();
  }

  // A Ruuvi Air's section; asks the server for its week when that is old.
  private airSectionOf(sensorMac: string): HTMLElement | null {
    const reading = this.deps.readings.get(sensorMac);
    if (!reading || !hasAir(reading)) return null;
    const asked = this.airAsked.get(sensorMac) ?? 0;
    if (nowSeconds() - asked > AIR_HISTORY_SECONDS) {
      this.airAsked.set(sensorMac, nowSeconds());
      this.deps.send({ type: "getAirHistory", sensorMac });
    }
    return airSection(reading, this.airHistory.get(sensorMac) ?? null);
  }

  // What is wrong with a sensor, in words, for its card.
  problemsOf(sensorMac: string): string[] {
    return this.healthOf(sensorMac)?.issues.map((issue) => issue.title) ?? [];
  }

  private healthOf(sensorMac: string): SensorHealth | undefined {
    return this.health?.data.sensors.find(
      (sensor) => sensor.sensorMac === sensorMac.toLowerCase(),
    );
  }

  private displayName(sensorMac: string): string {
    return this.deps.names.get(sensorMac) ?? sensorMac.slice(-8).toUpperCase();
  }

  // The header's health button is there only when something is wrong.
  private showHealthButton(): void {
    const button = document.getElementById("health-btn");
    if (!button) return;
    const count = problemCount(this.health?.data ?? null);
    button.hidden = count === 0;
    button.textContent = `⚠ ${count}`;
    button.setAttribute(
      "aria-label",
      `Sensor health: ${count} need${count === 1 ? "s" : ""} attention`,
    );
  }

  private healthPage(): PageView | null {
    if (!this.health) return null;
    return {
      title: "Sensor health",
      content: renderHealthPage({
        report: this.health.data,
        nameOf: (mac) => this.displayName(mac),
        onOpenSensor: (mac) => this.open("sensor", mac),
        historyUpdatePercent: this.health.historyUpdatePercent,
        now: nowSeconds(),
      }),
    };
  }

  private sensorPage(sensorMac: string): PageView {
    const { isAdmin, token } = this.deps.admin();
    const admin = { sensorMac, adminToken: token };
    const health = this.healthOf(sensorMac);
    const model = {
      sensorMac,
      name: this.deps.names.get(sensorMac) ?? null,
      tags: this.deps.tags.get(sensorMac) ?? [],
      reading: this.deps.readings.get(sensorMac) ?? null,
      isAdmin,
      sections: [
        this.airSectionOf(sensorMac),
        eventsSection(this.events, sensorMac, this.eventRowOptions()),
        health ? healthSection(health, nowSeconds()) : null,
      ].filter((element) => element !== null),
      onRename: (customName: string) =>
        this.deps.send(
          customName
            ? { type: "setSensorName", customName, ...admin }
            : { type: "deleteSensorName", ...admin },
        ),
      onTags: (tags: string[]) =>
        this.deps.send({ type: "setSensorTags", tags, ...admin }),
    };
    return { title: sensorPageTitle(model), content: renderSensorPage(model) };
  }
}
