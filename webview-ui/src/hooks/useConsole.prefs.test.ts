import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, renderHook } from "@testing-library/react";
import { useConsole } from "./useConsole";
import { DEFAULT_SETTINGS } from "../../../types/guards";
import type { ConsoleEntry, ConsoleSettings } from "../../../types/messages";

/**
 * A fake host records what the UI sends. SETTINGS_CHANGED (after the dialog's OK) applies a lowered
 * cap to the live lists, with CC3-R14's one trim notice.
 */

let sent: Array<{ action: string; payload: unknown }>;

function fromHost(action: string, payload: unknown) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { action, payload } }));
  });
}

const entries = (n: number): ConsoleEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    requestId: `e${i}`,
    engine: "extendscript" as const,
    input: `${i}`,
    timestamp: i,
  }));

const withCaps = (s: Partial<ConsoleSettings>): ConsoleSettings => ({ ...DEFAULT_SETTINGS, ...s });

function mounted(count: number, history = 0) {
  const hook = renderHook(() => useConsole());
  fromHost("STATE_RESTORED", {
    entries: entries(count),
    inputHistory: Array.from({ length: history }, (_, i) => `h${i}`),
    settings: DEFAULT_SETTINGS,
  });
  return hook;
}

const notices = (result: { current: ReturnType<typeof useConsole> }) =>
  result.current.entries.filter((e) => e.kind === "notice");

beforeEach(() => {
  sent = [];
  (window as unknown as { uxpHost: unknown }).uxpHost = {
    postMessage: (m: { action: string; payload: unknown }) => sent.push(m),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  delete (window as unknown as { uxpHost?: unknown }).uxpHost;
  vi.restoreAllMocks();
});

describe("the gear", () => {
  it("openPreferences asks the host to open the dialog, with no payload", () => {
    const { result } = mounted(0);
    sent = [];
    act(() => result.current.openPreferences());
    expect(sent).toEqual([{ action: "OPEN_PREFERENCES", payload: null }]);
  });
});

describe("SETTINGS_CHANGED", () => {
  it("replaces the settings", () => {
    const { result } = mounted(3);
    fromHost("SETTINGS_CHANGED", withCaps({ fontSize: 20, undoPerCommand: true }));
    expect(result.current.settings.fontSize).toBe(20);
    expect(result.current.settings.undoPerCommand).toBe(true);
    expect(result.current.entries).toHaveLength(3);
    expect(notices(result)).toHaveLength(0);
  });

  it("a lowered entry cap trims the live list oldest first and says so, once", () => {
    const { result } = mounted(10);
    fromHost("SETTINGS_CHANGED", withCaps({ maxEntries: 4 }));
    const real = result.current.entries.filter((e) => e.kind !== "notice");
    expect(real.map((e) => e.input)).toEqual(["6", "7", "8", "9"]);
    expect(notices(result)).toHaveLength(1);
    expect(notices(result)[0].result?.result?.response).toMatch(/Entry limit \(4\)/);
    // A later trim in the same panel lifetime adds no second notice (the first one).
    fromHost("SETTINGS_CHANGED", withCaps({ maxEntries: 2 }));
    expect(notices(result)).toHaveLength(1);
    // The cap counts the notice line too, as at every other trim (appendEntryCapped).
    expect(result.current.entries).toHaveLength(2);
  });

  it("a lowered history cap trims the input history, oldest first", () => {
    const { result } = mounted(0, 8);
    fromHost("SETTINGS_CHANGED", withCaps({ maxHistory: 3 }));
    act(() => void 0);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      let got: string | null = null;
      act(() => {
        got = result.current.historyPrev();
      });
      if (got !== null) seen.push(got);
    }
    expect(seen.slice(0, 3)).toEqual(["h7", "h6", "h5"]);
    expect(seen.at(-1)).toBe("h5");
  });

  it("a raised or unchanged cap trims nothing and shows no notice (negative)", () => {
    const { result } = mounted(10);
    fromHost("SETTINGS_CHANGED", withCaps({ maxEntries: 10 }));
    fromHost("SETTINGS_CHANGED", withCaps({ maxEntries: 50_000 }));
    expect(result.current.entries).toHaveLength(10);
    expect(notices(result)).toHaveLength(0);
  });

  it.for([
    ["a string", "settings"],
    ["null", null],
    ["no engine", { fontSize: 18 }],
    ["a fractional cap", { ...DEFAULT_SETTINGS, maxEntries: 2.5 }],
    ["a zero font size", { ...DEFAULT_SETTINGS, fontSize: 0 }],
  ] as const)(
    "a malformed payload (%s) is ignored: settings and entries stay (negative)",
    ([, payload]) => {
      const { result } = mounted(6);
      fromHost("SETTINGS_CHANGED", payload);
      expect(result.current.settings).toEqual(DEFAULT_SETTINGS);
      expect(result.current.entries).toHaveLength(6);
    },
  );
});
