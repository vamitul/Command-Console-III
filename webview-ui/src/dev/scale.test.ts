import { afterEach, describe, expect, it } from "vite-plus/test";
import { act, renderHook, waitFor } from "@testing-library/react";
import { installMockHost, uninstallMockHost } from "./mock-host";
import { useConsole } from "../hooks/useConsole";
import { DEFAULT_SETTINGS } from "../../../types/guards";
import type {
  ConsoleEntry,
  ConsoleState,
  Envelope,
  ExecuteLogEntry,
} from "../../../types/messages";

/**
 * These go through the real bridge path, window.postMessage. UXP's own limit on the size of a
 * <webview> message can only be tested in InDesign.
 */

function bigResult(i: number): { result: Envelope; logs: ExecuteLogEntry[] } {
  const result: Envelope = {
    dataType: "ARRAY",
    response: [
      { dataType: "NUMBER", response: i },
      { dataType: "STRING", response: `frame-${i}` },
      { dataType: "BOOLEAN", response: i % 2 === 0 },
    ],
  };
  return { result, logs: [] };
}

function makeLargeState(
  entryCount: number,
  historyCount: number,
  maxEntries = 10_000,
): ConsoleState {
  const entries: ConsoleEntry[] = Array.from({ length: entryCount }, (_, i) => {
    const engine = i % 2 === 0 ? "extendscript" : "uxp";
    const { result, logs } = bigResult(i);
    return {
      requestId: `bulk-${i}`,
      engine,
      input: `app.activeDocument.pages[${i}].textFrames.everyItem().getElements()`,
      timestamp: i,
      result: { requestId: `bulk-${i}`, engine, ok: true, result, logs, durationMs: 1 },
    };
  });
  const inputHistory = Array.from({ length: historyCount }, (_, i) => `command-${i}`);
  return {
    entries,
    inputHistory,
    settings: {
      ...DEFAULT_SETTINGS,
      engine: "extendscript",
      fontSize: 14,
      initScripts: { uxp: "", extendscript: "" },
      undoPerCommand: false,
      transpileBypass: false,
      displayFilter: "all",
      maxEntries,
      maxHistory: maxEntries,
    },
  };
}

describe("scale — 10k-entry restore through the real bridge", () => {
  afterEach(() => {
    uninstallMockHost();
  });

  it("restores 10,000 entries + 10,000 history items without hanging, at a realistic size", async () => {
    const state = makeLargeState(10_000, 10_000);
    const json = JSON.stringify(state);
    // eslint-disable-next-line no-console -- reports the measured size
    console.log(`10k-entry synthetic state: ${(json.length / 1024 / 1024).toFixed(2)}MB`);
    expect(json.length).toBeLessThan(10 * 1024 * 1024); // generous ceiling, not a tight bound

    installMockHost({ latencyMs: 0, persist: false, toolbar: false, initialState: state });
    const { result } = renderHook(() => useConsole());

    const started = Date.now();
    await waitFor(() => expect(result.current.entries.length).toBeGreaterThan(0), {
      timeout: 5000,
    });
    const elapsedMs = Date.now() - started;
    expect(elapsedMs).toBeLessThan(5000); // must not hang

    expect(result.current.entries).toHaveLength(10_000);
    expect(result.current.settings.maxEntries).toBe(10_000);
  });

  it("caps on restore, not just on growth — a payload OVER the configured cap gets trimmed client-side too", async () => {
    // A saved state can be over the cap, for example when the cap was lowered since.
    const state = makeLargeState(150, 150, 100);
    installMockHost({ latencyMs: 0, persist: false, toolbar: false, initialState: state });
    const { result } = renderHook(() => useConsole());

    await waitFor(() => expect(result.current.entries.length).toBeGreaterThan(0));
    expect(result.current.entries).toHaveLength(100);
    // The newest 100 survive.
    expect(result.current.entries[result.current.entries.length - 1].requestId).toBe("bulk-149");

    // The hook does not expose inputHistory, so walk it with historyPrev, which repeats the oldest
    // entry once it gets there.
    const seen: (string | null)[] = [];
    let last: string | null = null;
    for (let i = 0; i < 200; i++) {
      // act() returns a wrapper of its own, not historyPrev()'s value.
      let value: string | null = null;
      act(() => {
        value = result.current.historyPrev();
      });
      if (value === last) break;
      seen.push(value);
      last = value;
    }
    expect(seen).toHaveLength(100);
    expect(seen[seen.length - 1]).toBe("command-50");
  });
});
