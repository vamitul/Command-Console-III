import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { render, screen, waitFor } from "@testing-library/react";
import { ConsoleOutput } from "./ConsoleOutput";
import type { UiConsoleEntry } from "../../hooks/console-entries";

/**
 * jsdom has no layout and reports 0 for every size, so the list would see an empty viewport. The
 * overrides below give the viewport and each row a fixed height.
 */
const VIEWPORT_HEIGHT = 600;
const ROW_HEIGHT = 48;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get: () => ROW_HEIGHT,
  });
  // For the last item, scrollToIndex computes its target from scrollHeight and clientHeight. At
  // jsdom's 0 the target would always be 0.
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => VIEWPORT_HEIGHT,
  });
  // Any value well above clientHeight will do: no test checks the exact scrollTop.
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get: () => 100_000,
  });
  Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      width: 800,
      height: VIEWPORT_HEIGHT,
      top: 0,
      left: 0,
      right: 800,
      bottom: VIEWPORT_HEIGHT,
      x: 0,
      y: 0,
      toJSON() {},
    }),
  });
  // jsdom's scrollTo neither moves scrollTop nor fires "scroll". The event goes out in a microtask,
  // because a synchronous one would land inside React's commit, where a nested flushSync is
  // silently dropped. Tests must therefore wait for the scroll.
  HTMLElement.prototype.scrollTo = function (opts?: ScrollToOptions | number) {
    if (typeof opts === "object" && opts.top !== undefined) {
      this.scrollTop = opts.top;
      queueMicrotask(() => this.dispatchEvent(new Event("scroll")));
    }
  };
});

afterAll(() => {
  // @ts-expect-error -- restoring jsdom's own descriptor
  delete HTMLElement.prototype.offsetHeight;
  // @ts-expect-error -- restoring jsdom's own descriptor
  delete HTMLElement.prototype.clientHeight;
  // @ts-expect-error -- restoring jsdom's own descriptor
  delete HTMLElement.prototype.scrollHeight;
  // @ts-expect-error -- restoring jsdom's own descriptor
  delete HTMLElement.prototype.getBoundingClientRect;
  // @ts-expect-error -- restoring jsdom's own descriptor
  delete HTMLElement.prototype.scrollTo;
});

function makeEntries(count: number): UiConsoleEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    requestId: `r${i}`,
    engine: i % 2 === 0 ? "extendscript" : "uxp",
    input: `command number ${i}`,
    timestamp: i,
    result: {
      requestId: `r${i}`,
      engine: i % 2 === 0 ? "extendscript" : "uxp",
      ok: true,
      result: { dataType: "NUMBER", response: i },
      logs: [],
      durationMs: 1,
    },
  }));
}

describe("ConsoleOutput windowing (CC3-A07 — bounded DOM regardless of history depth)", () => {
  it("mounts far fewer entries than the total when the list is large", () => {
    const entries = makeEntries(500);
    render(<ConsoleOutput entries={entries} showEngineTags={false} />);

    // About 13 rows fit. The bound is loose so that it does not pin the overscan.
    const mounted = screen.getAllByText(/^command number \d+$/);
    expect(mounted.length).toBeGreaterThan(0);
    expect(mounted.length).toBeLessThan(100);
  });

  it("mounts every entry when the list is small enough to fit", () => {
    const entries = makeEntries(3);
    render(<ConsoleOutput entries={entries} showEngineTags={false} />);
    expect(screen.getAllByText(/^command number \d+$/)).toHaveLength(3);
  });

  it("renders the newest entries, not just the earliest, from a large list", async () => {
    const entries = makeEntries(500);
    render(<ConsoleOutput entries={entries} showEngineTags={false} />);
    await waitFor(() => {
      expect(screen.getByText("command number 499")).toBeInTheDocument();
    });
    expect(screen.queryByText("command number 0")).not.toBeInTheDocument();
  });
});

/**
 * The panel tests need these attributes: test/support/panel.ts takes as the new entry the first row
 * whose data-index is at or past the data-count from before the run. A row that scrolls into view
 * is new to the DOM too, so it cannot go by that.
 */
describe("ConsoleOutput test hooks", () => {
  it("exposes the entry total and each row's index", () => {
    const { container } = render(
      <ConsoleOutput entries={makeEntries(500)} showEngineTags={false} />,
    );
    expect((container.querySelector("[data-count]") as HTMLElement).dataset.count).toBe("500");
    const row = container.querySelector("[data-index]") as HTMLElement;
    expect(row.querySelector("[data-entry]")).not.toBeNull();
    expect(Number(row.dataset.index)).toBeGreaterThanOrEqual(0);
  });
});

describe("ConsoleOutput with no entries", () => {
  it("renders no text and no rows", () => {
    const { container } = render(<ConsoleOutput entries={[]} showEngineTags={false} />);
    expect(container.textContent).toBe("");
    expect(container.querySelectorAll("[data-index]")).toHaveLength(0);
    expect((container.querySelector("[data-count]") as HTMLElement).dataset.count).toBe("0");
  });
});
