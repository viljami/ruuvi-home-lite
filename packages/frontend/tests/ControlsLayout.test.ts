import { beforeEach, describe, expect, it } from "vitest";
import { ControlsLayout } from "../src/components/ControlsLayout/ControlsLayout.js";

// A media query the test can flip.
class FakeQuery extends EventTarget {
  matches = false;
  set(matches: boolean): void {
    this.matches = matches;
    this.dispatchEvent(new Event("change"));
  }
}

const ids = (selector: string) =>
  [...document.querySelector(selector)!.children].map((child) => child.id);

let query: FakeQuery;

beforeEach(() => {
  document.body.innerHTML = `
    <div id="header">
      <div id="metric-chips"></div>
      <div id="header-buttons">
        <button id="health-btn"></button>
        <button id="clear-selection-btn"></button>
      </div>
    </div>
    <div id="footer" hidden></div>`;
  query = new FakeQuery();
  const byId = (id: string) => document.getElementById(id)!;
  new ControlsLayout(
    {
      chips: byId("metric-chips"),
      clear: byId("clear-selection-btn"),
      headerButtons: byId("header-buttons"),
      footer: byId("footer"),
    },
    query as unknown as MediaQueryList,
  );
});

describe("ControlsLayout", () => {
  it("keeps the chips in the header on a wide screen", () => {
    expect(ids("#header")).toEqual(["metric-chips", "header-buttons"]);
    expect(document.getElementById("footer")!.hidden).toBe(true);
  });

  it("moves the chips and Clear to the footer and back", () => {
    query.set(true);
    expect(ids("#footer")).toEqual(["clear-selection-btn", "metric-chips"]);
    expect(ids("#header-buttons")).toEqual(["health-btn"]);
    expect(document.getElementById("footer")!.hidden).toBe(false);

    query.set(false);
    expect(ids("#header")).toEqual(["metric-chips", "header-buttons"]);
    expect(ids("#header-buttons")).toEqual([
      "health-btn",
      "clear-selection-btn",
    ]);
    expect(document.getElementById("footer")!.hidden).toBe(true);
  });
});
