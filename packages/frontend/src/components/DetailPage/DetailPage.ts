import "./DetailPage.css";

// A page that opens over the dashboard: the whole screen on a phone, a
// panel on a wide screen. Shows one thing at a time; what it shows and its
// address are the caller's (see utils/Router.ts).

export class DetailPage extends HTMLElement {
  private readonly titleElement = document.createElement("h1");
  private readonly body = document.createElement("div");
  private readonly back = document.createElement("button");
  private readonly notice = document.createElement("p");
  private returnFocus: HTMLElement | null = null;
  onClose: () => void = () => {};

  constructor() {
    super();
    this.hidden = true;
    this.setAttribute("role", "dialog");
    this.setAttribute("aria-modal", "true");

    const panel = document.createElement("div");
    panel.className = "detail-panel";
    const header = document.createElement("header");
    header.className = "detail-header";
    this.back.type = "button";
    this.back.className = "detail-back";
    this.back.setAttribute("aria-label", "Back to the dashboard");
    this.back.textContent = "‹";
    this.back.addEventListener("click", () => this.onClose());
    this.titleElement.className = "detail-title";
    this.titleElement.id = "detail-title";
    this.setAttribute("aria-labelledby", "detail-title");
    header.append(this.back, this.titleElement);
    this.body.className = "detail-body";
    this.notice.className = "detail-notice";
    this.notice.setAttribute("role", "status");
    this.notice.hidden = true;
    panel.append(header, this.notice, this.body);
    this.append(panel);

    // A tap beside the panel (wide screens) closes it.
    this.addEventListener("click", (event) => {
      if (event.target === this) this.onClose();
    });
    this.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.onClose();
    });
  }

  get isOpen(): boolean {
    return !this.hidden;
  }

  show(title: string, content: Node): void {
    if (this.hidden) {
      this.returnFocus = document.activeElement as HTMLElement | null;
    }
    // A redraw keeps the focus on the same control (its data-tag).
    const active = document.activeElement as HTMLElement | null;
    const key = this.body.contains(active) ? active?.dataset.tag : undefined;
    this.titleElement.textContent = title;
    this.body.replaceChildren(content);
    if (key) {
      this.body
        .querySelector<HTMLElement>(`[data-tag="${CSS.escape(key)}"]`)
        ?.focus();
    }
    if (this.hidden) {
      this.hidden = false;
      this.body.scrollTop = 0;
      this.back.focus();
    }
  }

  // A line under the title: the server's answer to what was just done.
  // Empty takes it away.
  say(message: string): void {
    this.notice.textContent = message;
    this.notice.hidden = message === "";
  }

  hide(): void {
    if (this.hidden) return;
    this.hidden = true;
    this.say("");
    this.body.replaceChildren();
    this.returnFocus?.focus?.();
    this.returnFocus = null;
  }
}

customElements.define("detail-page", DetailPage);
