import { createTransport } from "nodemailer";
import type { Alert } from "@ruuvi-home/shared";
import type { MailConfig } from "../config.js";

// Sends alerts as plain text email through the SMTP server the owner set
// up (install.sh --mail). Always over TLS: the password never travels in
// the clear.

export interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
}

const SEND_TIMEOUT_MS = 20_000;

export function createMailer(config: MailConfig): Mailer {
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    requireTLS: true,
    auth: config.user
      ? { user: config.user, pass: config.password ?? "" }
      : undefined,
    connectionTimeout: SEND_TIMEOUT_MS,
    greetingTimeout: SEND_TIMEOUT_MS,
    socketTimeout: SEND_TIMEOUT_MS,
  });
  return {
    send: async (to, subject, text) => {
      await transport.sendMail({ from: config.from, to, subject, text });
    },
  };
}

// One mail for what turned up together. With the dashboard's address
// (DASHBOARD_URL) each alert links to its page.
export function alertMail(
  alerts: readonly Alert[],
  dashboardUrl: string | null,
): { subject: string; text: string } {
  const first = alerts[0]?.title ?? "Nothing new";
  const subject =
    alerts.length > 1
      ? `Ruuvi Home: ${first} and ${alerts.length - 1} more`
      : `Ruuvi Home: ${first}`;
  const base = dashboardUrl?.replace(/\/+$/, "");
  const text = alerts
    .map((alert) =>
      [alert.title, alert.body, base ? `${base}/${alert.link}` : ""]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  return {
    subject,
    text: `${text}\n\nSent by Ruuvi Home Lite on your own network.\n`,
  };
}
