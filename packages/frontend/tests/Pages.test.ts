import { describe, expect, it } from "vitest";
import { Pages } from "../src/utils/Pages.js";

function fakeWindow(hash = "") {
  const listeners: (() => void)[] = [];
  const location = {
    pathname: "/",
    search: "",
    _hash: hash,
    get hash() {
      return this._hash;
    },
    set hash(value: string) {
      this._hash = value;
      listeners.forEach((listener) => listener());
    },
  };
  return {
    location,
    history: {
      back: () => (location.hash = ""),
      replaceState: () => (location._hash = ""),
    },
    addEventListener: (type: string, listener: () => void) => {
      if (type === "hashchange") listeners.push(listener);
    },
  };
}

const view = (text: string) => {
  const content = document.createElement("div");
  content.textContent = text;
  return { title: text, content };
};
const shown = () =>
  [...document.querySelectorAll("detail-page")]
    .at(-1)!
    .querySelector(".detail-body")!.textContent;

describe("Pages", () => {
  it("shows the page an address names, and the dashboard for any other", () => {
    const win = fakeWindow("#/sensor/aa");
    const pages = new Pages(win as never);
    pages.register("sensor", (mac) =>
      mac === "aa" ? view(`sensor ${mac}`) : null,
    );
    pages.start();
    expect(pages.isOpen).toBe(true);
    expect(shown()).toBe("sensor aa");
    pages.open("sensor", "zz");
    expect(pages.isOpen).toBe(false);
    pages.open("nothing");
    expect(pages.isOpen).toBe(false);
  });

  it("redraws the open page, but not under a text field in use", () => {
    let count = 0;
    const pages = new Pages(fakeWindow() as never);
    pages.register("heating", () => view(`drawn ${++count}`));
    pages.start();
    pages.refresh();
    expect(count).toBe(0);
    pages.open("heating");
    pages.refresh();
    expect(shown()).toBe("drawn 2");
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    pages.refresh();
    expect(shown()).toBe("drawn 2");
    input.remove();
  });
});
