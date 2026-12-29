// Addresses of the pages that open over the dashboard, kept in the URL's
// hash so the phone's back button closes a page and a page can be linked:
// "#/sensor/aa:bb:cc:dd:ee:ff", "#/heating". An empty hash is the dashboard.

export interface Route {
  name: string;
  param: string | null;
}

export function parseRoute(hash: string): Route | null {
  const match = /^#\/([a-z-]+)(?:\/([^/?#]+))?$/.exec(hash);
  if (!match) return null;
  let param: string | null = null;
  if (match[2] !== undefined) {
    try {
      param = decodeURIComponent(match[2]);
    } catch {
      return null;
    }
  }
  return { name: match[1]!, param };
}

export function routeHash(name: string, param?: string): string {
  return `#/${name}${param === undefined ? "" : `/${encodeURIComponent(param)}`}`;
}

// The parts of `window` the router uses.
export type BrowserWindow = Pick<Window, "addEventListener" | "history"> & {
  location: Pick<Location, "hash" | "pathname" | "search">;
};

export class Router {
  // Pages opened from within the app, which "back" can close.
  private opened = 0;

  constructor(
    private readonly onChange: (route: Route | null) => void,
    private readonly win: BrowserWindow = window,
  ) {
    win.addEventListener("hashchange", () => this.notify());
    win.addEventListener("popstate", () => {
      this.opened = Math.max(this.opened - 1, 0);
    });
  }

  get current(): Route | null {
    return parseRoute(this.win.location.hash);
  }

  // Call once the app can show a page, for an address opened directly.
  start(): void {
    if (this.current) this.notify();
  }

  open(name: string, param?: string): void {
    const hash = routeHash(name, param);
    if (this.win.location.hash === hash) return;
    this.opened++;
    this.win.location.hash = hash;
  }

  // Back to where the page was opened from; a page opened by its address
  // has nothing to go back to, so its address is cleared instead.
  close(): void {
    if (!this.current) return;
    if (this.opened > 0) {
      this.win.history.back();
      return;
    }
    this.win.history.replaceState(
      null,
      "",
      this.win.location.pathname + this.win.location.search,
    );
    this.notify();
  }

  private notify(): void {
    this.onChange(this.current);
  }
}
