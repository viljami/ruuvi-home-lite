import { note, section } from "../SensorPage/SensorPage.js";
import "./SettingsPage.css";

// The page behind the gear: the admin's sign-in, and how this home tells
// about what is new (a notification in this browser, a mail to the admin).
// Last on it: which build is running.

export interface MailSettings {
  email: string;
  // Whether the Pi has a mail server to send through.
  mailReady: boolean;
}

export interface SettingsPageModel {
  isAdmin: boolean;
  onSignIn: (password: string) => void;
  onSignOut: () => void;
  browser: { supported: boolean; enabled: boolean };
  onBrowser: (on: boolean) => void;
  // Null until the server has told the admin.
  mail: MailSettings | null;
  onEmail: (email: string) => void;
  // The running build, such as "3.2.0 (5fbc687)".
  version: string;
}

function button(words: string): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "detail-button";
  element.textContent = words;
  return element;
}

// One field and its button. The field is marked while it holds something
// unsent, so a redraw of the page leaves it alone.
interface Field {
  type: string;
  name: string;
  autocomplete: AutoFill;
  placeholder: string;
  label: string;
  value?: string;
  maxLength?: number;
}

function fieldForm(
  field: Field,
  action: string,
  onSubmit: (value: string, input: HTMLInputElement) => void,
): HTMLElement {
  const form = document.createElement("form");
  form.className = "detail-form";
  const input = document.createElement("input");
  input.className = "detail-input";
  input.type = field.type;
  input.name = field.name;
  input.autocomplete = field.autocomplete;
  input.placeholder = field.placeholder;
  input.value = field.value ?? "";
  if (field.maxLength) input.maxLength = field.maxLength;
  input.setAttribute("aria-label", field.label);
  const send = document.createElement("button");
  send.className = "detail-button";
  send.type = "submit";
  send.textContent = action;
  form.append(input, send);
  form.addEventListener("input", () => {
    form.dataset.dirty = "true";
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    delete form.dataset.dirty;
    onSubmit(input.value.trim(), input);
    input.blur();
  });
  return form;
}

function adminSection(model: SettingsPageModel): HTMLElement {
  if (model.isAdmin) {
    const out = button("Sign out");
    out.dataset.signOut = "";
    out.addEventListener("click", model.onSignOut);
    return section(
      "Admin",
      out,
      note(
        "Signed in: you can name and tag sensors, and name and resolve events.",
      ),
    );
  }
  return section(
    "Admin",
    fieldForm(
      {
        type: "password",
        name: "password",
        autocomplete: "current-password",
        placeholder: "Admin password",
        label: "Admin password",
      },
      "Sign in",
      (password, input) => {
        input.value = "";
        if (password) model.onSignIn(password);
      },
    ),
    note("The password was set when the app was installed (ADMIN_PASSWORD)."),
  );
}

function browserSection(model: SettingsPageModel): HTMLElement {
  if (!model.browser.supported) {
    return section(
      "Notifications on this device",
      note(
        "This browser shows notifications only for a dashboard opened over https, and an iPhone only once the dashboard is added to the home screen.",
      ),
    );
  }
  const { enabled } = model.browser;
  const toggle = button(enabled ? "On: tap to turn off" : "Turn on");
  toggle.dataset.notify = "";
  toggle.classList.add("settings-toggle");
  toggle.setAttribute("aria-pressed", String(enabled));
  toggle.setAttribute("aria-label", "Notifications in this browser");
  toggle.addEventListener("click", () => model.onBrowser(!enabled));
  return section(
    "Notifications on this device",
    toggle,
    note(
      "Tells when a sensor needs attention or measures something unusual, while the dashboard is open in this browser.",
    ),
  );
}

function mailSection(model: SettingsPageModel): HTMLElement | null {
  if (!model.isAdmin || !model.mail) return null;
  if (!model.mail.mailReady) {
    return section(
      "Alerts by email",
      note(
        "Email is not set up on the Pi yet. Run “sudo bash install.sh --mail” there to name the mail server, then set the address here.",
      ),
    );
  }
  return section(
    "Alerts by email",
    fieldForm(
      {
        type: "email",
        name: "email",
        autocomplete: "email",
        maxLength: 254,
        value: model.mail.email,
        placeholder: "name@example.org",
        label: "Email address for alerts",
      },
      "Save",
      (email) => model.onEmail(email),
    ),
    note(
      "A mail goes here when a sensor needs attention or measures something unusual. A new address gets a test mail at once. Leave it empty to stop.",
    ),
  );
}

export function renderSettingsPage(model: SettingsPageModel): HTMLElement {
  const page = document.createElement("div");
  page.className = "settings-page";
  page.append(
    browserSection(model),
    ...[mailSection(model)].filter((element) => element !== null),
    adminSection(model),
    section("About", note(`Ruuvi Home Lite ${model.version}`)),
  );
  return page;
}
