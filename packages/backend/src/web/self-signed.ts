import { execFileSync } from "child_process";
import { existsSync, mkdirSync } from "fs";
import { hostname } from "os";
import { dirname } from "path";

// Makes a self-signed certificate for the dashboard when HTTPS is wanted
// (WEB_HTTPS=true) and none is there: valid for 10 years, for this host's
// name, localhost and WEB_HOSTNAME. Browsers warn until it is trusted on
// each device. A certificate already there, made here or put there by
// hand, is never replaced.

export function certificateNames(
  host: string,
  extra: string | undefined,
): string[] {
  const names = [host, "localhost", ...(extra ?? "").split(",")]
    .map((n) => n.trim())
    .filter((n) => /^[A-Za-z0-9.-]+$/.test(n));
  return [...new Set(names)];
}

export function subjectAltName(names: string[]): string {
  return names
    .map((n) => (/^\d+(\.\d+){3}$/.test(n) ? `IP:${n}` : `DNS:${n}`))
    .join(",");
}

export function ensureSelfSigned(
  certPath: string,
  keyPath: string,
  extraNames = process.env.WEB_HOSTNAME,
): boolean {
  if (existsSync(certPath) && existsSync(keyPath)) return false;
  const names = certificateNames(hostname(), extraNames);
  mkdirSync(dirname(certPath), { recursive: true });
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-nodes",
      "-newkey",
      "rsa:2048",
      "-days",
      "3650",
      "-subj",
      `/CN=${names[0]}`,
      "-addext",
      `subjectAltName=${subjectAltName(names)}`,
      "-keyout",
      keyPath,
      "-out",
      certPath,
    ],
    { stdio: "ignore" },
  );
  return true;
}
