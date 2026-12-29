import {
  eventAlerts,
  freshAlerts,
  healthAlerts,
  type Alert,
  type HealthReport,
  type HomeEvent,
} from "@ruuvi-home/shared";
import { alertMail, type Mailer } from "./mailer.js";

// Mails the admin about what is new: an unusual event, a sensor that needs
// attention. The address is the admin's to set in the dashboard; the SMTP
// server is the owner's to set on the Pi. What was already told is kept, so
// a restart or a problem that comes and goes does not mail twice.

type Source = "events" | "health";

export interface AlertState {
  email: string; // empty: no mail
  sent: Partial<Record<Source, Record<string, number>>>;
}

export interface AlertStateStore {
  read(): Promise<AlertState | null>;
  write(state: AlertState): Promise<void>;
}

export interface AlertSettings {
  email: string;
  // Whether the Pi has an SMTP server to send through.
  mailReady: boolean;
}

export interface AlertServiceOptions {
  mailer: Mailer | null;
  dashboardUrl: string | null;
  // Sensor names by address.
  names: () => Promise<ReadonlyMap<string, string>>;
  now?: () => number;
}

const MAX_EMAIL_LENGTH = 254;
// One address, nothing that could start a new header line.
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

export function isEmail(value: string): boolean {
  return value.length <= MAX_EMAIL_LENGTH && EMAIL.test(value);
}

export class AlertService {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;

  constructor(
    private readonly store: AlertStateStore,
    private readonly options: AlertServiceOptions,
  ) {
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
  }

  async settings(): Promise<AlertSettings> {
    const state = await this.state();
    return { email: state.email, mailReady: this.options.mailer !== null };
  }

  // Sets the address (empty turns mail off). A new address gets a mail
  // right away, so a typo or a wrong SMTP setting shows at once. Answers
  // with a sentence when it did not work.
  setEmail(value: string): Promise<string | null> {
    return this.inOrder(async () => {
      const email = value.trim();
      const state = await this.state();
      if (email) {
        if (!isEmail(email)) return "That does not look like an email address";
        const { mailer } = this.options;
        if (!mailer) {
          return "Email is not set up on the Pi yet: run install.sh --mail there";
        }
        try {
          await mailer.send(
            email,
            "Ruuvi Home: alerts will come to this address",
            "Ruuvi Home Lite will write here when a sensor needs attention or measures something unusual.\n",
          );
        } catch (error) {
          console.warn("Test mail failed:", String(error));
          return `The mail server refused the test mail: ${String(error)}`;
        }
      }
      await this.store.write({ ...state, email });
      return null;
    });
  }

  onEvents(events: readonly HomeEvent[]): Promise<void> {
    return this.tell("events", async () =>
      eventAlerts(events, await this.options.names(), this.now()),
    );
  }

  onHealth(report: HealthReport): Promise<void> {
    return this.tell("health", async () =>
      healthAlerts(report, await this.options.names()),
    );
  }

  private async state(): Promise<AlertState> {
    return (await this.store.read()) ?? { email: "", sent: {} };
  }

  // One change of the state at a time.
  private inOrder<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  // What is new is remembered whether or not there is anyone to mail, so
  // an address set later hears only of what turns up after it.
  private tell(source: Source, current: () => Promise<Alert[]>): Promise<void> {
    return this.inOrder(async () => {
      const state = await this.state();
      const before = state.sent[source] ?? {};
      const { fresh, sent } = freshAlerts(await current(), before, this.now());
      if (JSON.stringify(sent) !== JSON.stringify(before)) {
        await this.store.write({
          ...state,
          sent: { ...state.sent, [source]: sent },
        });
      }
      const { mailer, dashboardUrl } = this.options;
      if (fresh.length === 0 || !state.email || !mailer) return;
      const { subject, text } = alertMail(fresh, dashboardUrl);
      await mailer.send(state.email, subject, text);
    }).catch((error: unknown) => {
      console.warn("Could not send an alert:", String(error));
    });
  }
}
