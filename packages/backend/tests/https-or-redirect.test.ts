import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { request as httpRequest } from "http";
import { request as httpsRequest } from "https";
import type { AddressInfo } from "net";
import WebSocket, { WebSocketServer } from "ws";
import {
  httpsLocation,
  httpsOrRedirect,
} from "../src/web/https-or-redirect.js";
import {
  certificateNames,
  ensureSelfSigned,
  subjectAltName,
} from "../src/web/self-signed.js";

// The shared test setup mocks http, https and ws; this test needs real sockets.
vi.unmock("http");
vi.unmock("https");
vi.unmock("ws");

describe("certificate names", () => {
  it("covers the host, localhost and WEB_HOSTNAME, without junk", () => {
    const names = certificateNames(
      "ruuvi",
      " ruuvi.home, 192.168.1.5,bad name",
    );
    expect(names).toEqual(["ruuvi", "localhost", "ruuvi.home", "192.168.1.5"]);
    expect(subjectAltName(names)).toBe(
      "DNS:ruuvi,DNS:localhost,DNS:ruuvi.home,IP:192.168.1.5",
    );
  });
});

describe("httpsLocation", () => {
  it.each([
    ["pi.local:3000", "/x?y=1", "https://pi.local/x?y=1"],
    ["192.168.1.5", "/", "https://192.168.1.5/"],
  ])("sends %s%s to the HTTPS port", (host, url, location) => {
    expect(httpsLocation({ headers: { host }, url } as any)).toBe(location);
  });

  it("refuses a host header it cannot trust", () => {
    expect(
      httpsLocation({ headers: { host: "evil.com/x" }, url: "/" } as any),
    ).toBeNull();
  });
});

describe("httpsOrRedirect on one port", () => {
  const dir = mkdtempSync(join(tmpdir(), "rhl-tls-"));
  const cert = join(dir, "web-server.crt");
  const key = join(dir, "web-server.key");
  let port = 0;
  let close: () => void = () => {};

  beforeAll(async () => {
    expect(ensureSelfSigned(cert, key, "ruuvi.home")).toBe(true);
    expect(ensureSelfSigned(cert, key, "ruuvi.home")).toBe(false); // kept
    const { server, https } = httpsOrRedirect(
      { cert: readFileSync(cert), key: readFileSync(key) },
      (_req, res) => res.end("dashboard"),
    );
    const wss = new WebSocketServer({ server: https });
    wss.on("connection", (ws) => ws.send("hello"));
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    port = (server.address() as AddressInfo).port;
    close = () => {
      wss.close();
      server.close();
    };
  });

  afterAll(() => {
    close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("redirects plain HTTP to https://", async () => {
    const res = await new Promise<any>((resolve, reject) =>
      httpRequest(
        { port, host: "127.0.0.1", path: "/a", headers: { host: "pi:3000" } },
        resolve,
      )
        .on("error", reject)
        .end(),
    );
    expect(res.statusCode).toBe(301);
    expect(res.headers.location).toBe("https://pi/a");
  });

  it("serves the dashboard and its WebSocket over TLS", async () => {
    const body = await new Promise<string>((resolve, reject) =>
      httpsRequest(
        { port, host: "127.0.0.1", rejectUnauthorized: false },
        (res) => {
          let text = "";
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () => resolve(text));
        },
      )
        .on("error", reject)
        .end(),
    );
    expect(body).toBe("dashboard");

    const ws = new WebSocket(`wss://127.0.0.1:${port}`, {
      rejectUnauthorized: false,
    });
    const message = await new Promise<string>((resolve, reject) => {
      ws.on("message", (data) => resolve(String(data)));
      ws.on("error", reject);
    });
    ws.close();
    expect(message).toBe("hello");
  });
});
