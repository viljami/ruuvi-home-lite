import { describe, expect, it, vi } from "vitest";
import {
  renderSettingsPage,
  type SettingsPageModel,
} from "../src/components/SettingsPage/SettingsPage.js";

const model = (
  changes: Partial<SettingsPageModel> = {},
): SettingsPageModel => ({
  isAdmin: false,
  onSignIn: vi.fn(),
  onSignOut: vi.fn(),
  browser: { supported: true, enabled: false },
  onBrowser: vi.fn(),
  mail: null,
  onEmail: vi.fn(),
  version: "3.2.0 (5fbc687)",
  ...changes,
});

const submit = (form: Element) =>
  form.dispatchEvent(new Event("submit", { cancelable: true }));

describe("settings page", () => {
  it("signs the admin in with the password, and never keeps it on the page", () => {
    const onSignIn = vi.fn();
    const page = renderSettingsPage(model({ onSignIn }));
    const input = page.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!;
    input.value = "secret";
    submit(input.form!);
    expect(onSignIn).toHaveBeenCalledWith("secret");
    expect(input.value).toBe("");
  });

  it("does not send an empty password", () => {
    const onSignIn = vi.fn();
    const page = renderSettingsPage(model({ onSignIn }));
    submit(page.querySelector("form")!);
    expect(onSignIn).not.toHaveBeenCalled();
  });

  it("tells anyone which build is running", () => {
    const page = renderSettingsPage(model());
    expect(page.textContent).toContain("Ruuvi Home Lite 3.2.0 (5fbc687)");
  });

  it("signs the admin out", () => {
    const onSignOut = vi.fn();
    const page = renderSettingsPage(model({ isAdmin: true, onSignOut }));
    expect(page.querySelector('input[type="password"]')).toBeNull();
    page.querySelector<HTMLButtonElement>("[data-sign-out]")!.click();
    expect(onSignOut).toHaveBeenCalled();
  });

  it.each([
    [false, true],
    [true, false],
  ])("turns browser notifications from %s to %s", (enabled, next) => {
    const onBrowser = vi.fn();
    const page = renderSettingsPage(
      model({ browser: { supported: true, enabled }, onBrowser }),
    );
    const button = page.querySelector<HTMLButtonElement>("[data-notify]")!;
    expect(button.getAttribute("aria-pressed")).toBe(String(enabled));
    button.click();
    expect(onBrowser).toHaveBeenCalledWith(next);
  });

  it("says why when the browser has no notifications", () => {
    const page = renderSettingsPage(
      model({ browser: { supported: false, enabled: false } }),
    );
    expect(page.querySelector("[data-notify]")).toBeNull();
    expect(page.textContent).toContain("https");
  });

  it("keeps the email address to the admin", () => {
    const page = renderSettingsPage(
      model({ mail: { email: "me@example.org", mailReady: true } }),
    );
    expect(page.querySelector('input[type="email"]')).toBeNull();
    expect(page.innerHTML).not.toContain("me@example.org");
  });

  it("lets the admin set where alerts are mailed", () => {
    const onEmail = vi.fn();
    const page = renderSettingsPage(
      model({
        isAdmin: true,
        mail: { email: "me@example.org", mailReady: true },
        onEmail,
      }),
    );
    const input = page.querySelector<HTMLInputElement>('input[type="email"]')!;
    expect(input.value).toBe("me@example.org");
    input.value = " new@example.org ";
    submit(input.form!);
    expect(onEmail).toHaveBeenCalledWith("new@example.org");
  });

  it("tells the admin how to set up mail on the Pi when it is not", () => {
    const page = renderSettingsPage(
      model({ isAdmin: true, mail: { email: "", mailReady: false } }),
    );
    expect(page.querySelector('input[type="email"]')).toBeNull();
    expect(page.textContent).toContain("install.sh --mail");
  });
});
