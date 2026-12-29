import { DetailPage } from "../components/DetailPage/DetailPage.js";
import { Router, type BrowserWindow, type Route } from "./Router.js";

// The pages that open over the dashboard, by the name in their address
// ("sensor" in "#/sensor/aa:bb"). A feature registers how its page is drawn;
// this shows the page the address names and redraws it when data changes.

export interface PageView {
  title: string;
  content: HTMLElement;
}

// Null when there is nothing to show for the address: the dashboard stays.
export type PageRenderer = (param: string | null) => PageView | null;

export class Pages {
  private readonly renderers = new Map<string, PageRenderer>();
  private readonly page = new DetailPage();
  private readonly router: Router;

  constructor(win: BrowserWindow = window) {
    this.router = new Router((route) => {
      // Another page: what was said about the last one is over.
      this.page.say("");
      this.show(route);
    }, win);
    this.page.onClose = () => this.router.close();
  }

  register(name: string, renderer: PageRenderer): void {
    this.renderers.set(name, renderer);
  }

  // Call once every page is registered: shows an address opened directly.
  start(): void {
    document.body.append(this.page);
    this.router.start();
  }

  open(name: string, param?: string): void {
    this.router.open(name, param);
  }

  // Shows a line on the open page, such as why something was refused.
  // False when no page is open to show it on.
  say(message: string): boolean {
    if (!this.page.isOpen) return false;
    this.page.say(message);
    return true;
  }

  get isOpen(): boolean {
    return this.page.isOpen;
  }

  // Redraws the open page after its data changed. A field in use, or a
  // form that holds something unsaved ([data-dirty]), is left alone:
  // redrawing would throw away what was typed.
  refresh(): void {
    const typing = ["INPUT", "TEXTAREA"].includes(
      document.activeElement?.tagName ?? "",
    );
    if (
      this.page.isOpen &&
      !typing &&
      !this.page.querySelector("[data-dirty]")
    ) {
      this.show(this.router.current);
    }
  }

  private show(route: Route | null): void {
    const view = route ? this.renderers.get(route.name)?.(route.param) : null;
    if (view) {
      this.page.show(view.title, view.content);
    } else {
      this.page.hide();
    }
  }
}
