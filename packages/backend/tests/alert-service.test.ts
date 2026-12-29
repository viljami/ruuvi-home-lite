import { describe, expect, it, vi } from "vitest";
import type { HealthReport, HomeEvent } from "@ruuvi-home/shared";
import { registerAlertMessages } from "../src/alerts/alert-messages.js";
import {
  AlertService,
  isEmail,
  type AlertState,
} from "../src/alerts/alert-service.js";
import { alertMail } from "../src/alerts/mailer.js";
import { dashboardUrl, loadMailConfig } from "../src/config.js";
import type { MessageHandler } from "../src/web-server.js";

const NOW = 1_000_000;
const MAC = "c1:00:00:00:00:02";

const event: HomeEvent = {
  id: "climate-c10000000002-100",
  kind: "climate",
  sensorMac: MAC,
  start: NOW - 1800,
  end: NOW - 600,
  score: 5,
  values: [{ name: "temperature", value: 72.9, usual: 21.4 }],
  status: "open",
};

const report = (kind: "battery-low" | null): HealthReport => ({
  generatedAt: NOW,
  gatewaySilentSince: null,
  sensors: [
    {
      sensorMac: MAC,
      lastSeen: NOW,
      temperature: 21,
      batteryVoltage: 2300,
      rssi: -70,
      received: 0.9,
      issues: kind
        ? [{ kind, title: "Battery low", advice: "Replace it." }]
        : [],
    },
  ],
});

function setup(
  options: { email?: string; mail?: boolean; fail?: boolean } = {},
) {
  let state: AlertState | null =
    options.email === undefined ? null : { email: options.email, sent: {} };
  const send = vi.fn(async () => {
    if (options.fail) throw new Error("535 bad login");
  });
  let now = NOW;
  const service = new AlertService(
    {
      read: async () => state,
      write: async (next) => {
        state = next;
      },
    },
    {
      mailer: options.mail === false ? null : { send },
      dashboardUrl: "http://pi.local/",
      names: async () => new Map([[MAC, "Sauna"]]),
      now: () => now,
    },
  );
  return {
    service,
    send,
    state: () => state,
    later: (seconds: number) => {
      now += seconds;
    },
  };
}

describe("AlertService", () => {
  it("mails a new event once", async () => {
    const { service, send } = setup({ email: "me@example.org" });
    await service.onEvents([event]);
    await service.onEvents([event]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "me@example.org",
      "Ruuvi Home: Sauna: temperature unusually high",
      expect.stringContaining(`http://pi.local/#/event/${event.id}`),
    );
  });

  it("mails a new health problem once, also after a restart", async () => {
    const first = setup({ email: "me@example.org" });
    await first.service.onHealth(report("battery-low"));
    expect(first.send).toHaveBeenCalledTimes(1);

    const restarted = setup({ email: "me@example.org" });
    await restarted.service.onHealth(report("battery-low"));
    restarted.send.mockClear();
    restarted.later(60);
    await restarted.service.onHealth(report("battery-low"));
    expect(restarted.send).not.toHaveBeenCalled();
  });

  it("keeps events and health problems apart", async () => {
    const { service, send, later } = setup({ email: "me@example.org" });
    await service.onHealth(report("battery-low"));
    later(3 * 86_400);
    await service.onEvents([]);
    await service.onHealth(report("battery-low"));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("mails nothing without an address, and nothing old once one is set", async () => {
    const { service, send } = setup();
    await service.onEvents([event]);
    expect(send).not.toHaveBeenCalled();
    expect(await service.setEmail("me@example.org")).toBeNull();
    send.mockClear();
    await service.onEvents([event]);
    expect(send).not.toHaveBeenCalled();
  });

  it("survives a mail server that fails", async () => {
    const { service } = setup({ email: "me@example.org", fail: true });
    await expect(service.onEvents([event])).resolves.toBeUndefined();
  });

  it("sends a test mail to a new address and keeps it", async () => {
    const { service, send, state } = setup();
    expect(await service.setEmail(" me@example.org ")).toBeNull();
    expect(send).toHaveBeenCalledWith(
      "me@example.org",
      expect.stringContaining("alerts"),
      expect.any(String),
    );
    expect(state()?.email).toBe("me@example.org");
    expect(await service.settings()).toEqual({
      email: "me@example.org",
      mailReady: true,
    });
  });

  it.each([
    ["a bad address", "not an address", {}, /email address/],
    [
      "a Pi without a mail server",
      "me@example.org",
      { mail: false },
      /install.sh --mail/,
    ],
    [
      "a mail server that refuses",
      "me@example.org",
      { fail: true },
      /535 bad login/,
    ],
  ])(
    "does not keep an address with %s",
    async (_name, email, options, message) => {
      const { service, state } = setup(options);
      expect(await service.setEmail(email)).toMatch(message);
      expect(state()?.email ?? "").toBe("");
    },
  );

  it("turns mail off with an empty address, also without a mail server", async () => {
    const { service, state } = setup({ email: "me@example.org", mail: false });
    expect(await service.setEmail("")).toBeNull();
    expect(state()?.email).toBe("");
    expect((await service.settings()).mailReady).toBe(false);
  });
});

describe("isEmail", () => {
  it.each([
    ["me@example.org", true],
    ["first.last+ruuvi@mail.example.fi", true],
    ["me@example", false],
    ["me example@x.org", false],
    ["a@b.org, c@d.org", false],
    ["a@b.org\nBcc: c@d.org", false],
    [`${"a".repeat(250)}@b.org`, false],
  ])("%s: %s", (value, expected) => {
    expect(isEmail(value)).toBe(expected);
  });
});

describe("alertMail", () => {
  const alerts = [
    {
      key: "a",
      title: "Sauna: Battery low",
      body: "Replace it.",
      link: "#/sensor/x",
    },
    { key: "b", title: "Attic: No readings", body: "", link: "#/sensor/y" },
  ];

  it("puts what turned up together into one mail", () => {
    const mail = alertMail(alerts, "http://pi.local");
    expect(mail.subject).toBe("Ruuvi Home: Sauna: Battery low and 1 more");
    expect(mail.text).toContain(
      "Sauna: Battery low\nReplace it.\nhttp://pi.local/#/sensor/x\n\nAttic: No readings\nhttp://pi.local/#/sensor/y",
    );
  });

  it("leaves the links out when the dashboard's address is not known", () => {
    expect(alertMail(alerts.slice(0, 1), null).text).not.toContain("#/");
  });
});

describe("mail settings", () => {
  it("has none until a mail server is named", () => {
    expect(loadMailConfig({})).toBeNull();
  });

  it("reads the server, with the user as the sender by default", () => {
    expect(
      loadMailConfig({
        SMTP_HOST: "smtp.example.org",
        SMTP_USER: "pi@example.org",
        SMTP_PASSWORD: "secret",
      }),
    ).toEqual({
      host: "smtp.example.org",
      port: 587,
      user: "pi@example.org",
      password: "secret",
      from: "pi@example.org",
    });
  });

  it("wants a sender", () => {
    expect(() => loadMailConfig({ SMTP_HOST: "smtp.example.org" })).toThrow(
      /MAIL_FROM/,
    );
  });

  it.each([
    ["http://pi.local", "http://pi.local"],
    ["https://192.168.1.5:8443", "https://192.168.1.5:8443"],
    ["pi.local", null],
    ["javascript:alert(1)", null],
    [undefined, null],
  ])("takes %s as the dashboard's address: %s", (value, expected) => {
    expect(dashboardUrl({ DASHBOARD_URL: value })).toBe(expected);
  });
});

describe("alert messages", () => {
  function messages() {
    const handlers = new Map<string, MessageHandler>();
    const keeper = {
      settings: vi.fn(async () => ({
        email: "me@example.org",
        mailReady: true,
      })),
      setEmail: vi.fn(async (email: string) =>
        email === "bad" ? "That does not look like an email address" : null,
      ),
    };
    registerAlertMessages(
      { addHandler: (type, handler) => handlers.set(type, handler) },
      keeper,
      (token) => token === "good",
    );
    const ask = async (request: Record<string, unknown>) => {
      const replies: object[] = [];
      await handlers.get(String(request.type))!(request, (m) =>
        replies.push(m),
      );
      return replies;
    };
    return { ask, keeper };
  }

  it("tells the address to the admin only", async () => {
    const { ask, keeper } = messages();
    expect(await ask({ type: "getAlertSettings", adminToken: "good" })).toEqual(
      [{ type: "alertSettings", email: "me@example.org", mailReady: true }],
    );
    expect(await ask({ type: "getAlertSettings", adminToken: "bad" })).toEqual([
      { type: "error", message: expect.stringMatching(/Admin/) },
    ]);
    expect(keeper.settings).toHaveBeenCalledTimes(1);
  });

  it("lets the admin set the address", async () => {
    const { ask, keeper } = messages();
    const replies = await ask({
      type: "setAlertEmail",
      adminToken: "good",
      email: "me@example.org",
    });
    expect(keeper.setEmail).toHaveBeenCalledWith("me@example.org");
    expect(replies).toEqual([
      { type: "alertSettings", email: "me@example.org", mailReady: true },
    ]);
  });

  it("says why an address was not taken", async () => {
    const { ask } = messages();
    expect(
      await ask({ type: "setAlertEmail", adminToken: "good", email: "bad" }),
    ).toEqual([{ type: "error", message: expect.stringMatching(/email/) }]);
  });

  it("does not let anyone else set it", async () => {
    const { ask, keeper } = messages();
    await ask({ type: "setAlertEmail", adminToken: "", email: "x@y.org" });
    expect(keeper.setEmail).not.toHaveBeenCalled();
  });
});
