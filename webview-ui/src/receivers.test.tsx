import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, render, renderHook, screen } from "@testing-library/react";
import App from "./App";
import { OutputEntry } from "./components/console/OutputEntry";
import { useConsole } from "./hooks/useConsole";
import { toExecuteResult } from "../../types/guards";

/**
 * A malformed host payload is dropped or repaired, never thrown on, and never crashes the React
 * tree. Messages arrive as UXP delivers them: a window MessageEvent through the real
 * client bridge.
 */
function fromHost(action: string, payload: unknown) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { action, payload } }));
  });
}

let sent: Array<{ action: string; payload: unknown }>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  sent = [];
  (window as any).uxpHost = { postMessage: (m: any) => sent.push(m) };
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  delete document.body.dataset.theme;
  delete document.body.dataset.contrast;
});

afterEach(() => {
  delete (window as any).uxpHost;
  warn.mockRestore();
});

describe("App receivers", () => {
  const label = () => screen.getByTitle("Current InDesign selection");

  it("shows a selection label, and null as no selection", () => {
    render(<App />);
    fromHost("SELECTION_CHANGED", "TextFrame");
    expect(label()).toHaveTextContent("TextFrame");
    fromHost("SELECTION_CHANGED", null);
    expect(label()).toHaveTextContent("no selection");
  });

  it.for([{ name: "Rectangle" }, ["a"], 42, undefined])(
    "a non-string selection (%j) shows no selection instead of crashing",
    (payload) => {
      render(<App />);
      fromHost("SELECTION_CHANGED", "TextFrame");
      fromHost("SELECTION_CHANGED", payload);
      expect(label()).toHaveTextContent("no selection");
    },
  );

  it("asks the host for the theme and selection once its receivers exist", () => {
    render(<App />);
    expect(sent.filter((m) => m.action === "PANEL_READY")).not.toHaveLength(0);
    fromHost("THEME_CHANGED", "lightest");
    expect(document.body.dataset.theme).toBe("lightest");
  });

  it("a theme sent before the App mounts is lost, which is why it asks", () => {
    fromHost("THEME_CHANGED", "light");
    render(<App />);
    expect(document.body.dataset.theme).toBeUndefined();
  });

  it("puts the panel's contrast on <body>, for the console and the Inspector alike", () => {
    render(<App />);
    const restore = (extra: object) =>
      fromHost("STATE_RESTORED", {
        entries: [],
        inputHistory: [],
        settings: {
          engine: "uxp",
          fontSize: 14,
          initScripts: { uxp: "", extendscript: "" },
          undoPerCommand: false,
          transpileBypass: false,
          ...extra,
        },
      });
    restore({ contrast: "high" });
    expect(document.body.dataset.contrast).toBe("high");
    restore({});
    expect(document.body.dataset.contrast).toBeUndefined();
    // Settings saved before CC3-T88 kept it in the Inspector's block.
    restore({ inspector: { fontSize: 12, density: "compact", contrast: "high" } });
    expect(document.body.dataset.contrast).toBe("high");
    restore({ contrast: "loud" });
    expect(document.body.dataset.contrast).toBeUndefined();
  });

  it("applies a known theme and ignores an unknown one", () => {
    render(<App />);
    fromHost("THEME_CHANGED", "light");
    expect(document.body.dataset.theme).toBe("light");
    fromHost("THEME_CHANGED", "neon");
    fromHost("THEME_CHANGED", { theme: "dark" });
    expect(document.body.dataset.theme).toBe("light");
  });

  it("a message whose data is null does not throw in the bridge", () => {
    render(<App />);
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => errors.push(e.error);
    window.addEventListener("error", onError);
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: null }));
    });
    window.removeEventListener("error", onError);
    expect(errors).toEqual([]);
    expect(label()).toBeInTheDocument();
  });
});

describe("useConsole receivers", () => {
  const settings = {
    engine: "uxp",
    fontSize: 12,
    initScripts: { uxp: "", extendscript: "" },
    undoPerCommand: false,
    transpileBypass: false,
    displayFilter: "all",
    maxEntries: 100,
    maxHistory: 100,
  };

  it.for([null, "state", 7, []])("a malformed STATE_RESTORED (%j) is ignored", (payload) => {
    const { result } = renderHook(() => useConsole());
    const before = result.current.settings;
    fromHost("STATE_RESTORED", payload);
    expect(result.current.entries).toEqual([]);
    expect(result.current.settings).toBe(before);
  });

  it("a partly malformed STATE_RESTORED keeps what is valid", () => {
    const { result } = renderHook(() => useConsole());
    fromHost("STATE_RESTORED", {
      entries: [
        { requestId: "a", engine: "uxp", input: "1", timestamp: 1 },
        { requestId: "b" },
        null,
      ],
      inputHistory: ["x", 3],
      settings: { ...settings, fontSize: "huge" },
    });
    expect(result.current.entries.map((e) => e.requestId)).toEqual(["a"]);
    expect(result.current.settings.engine).toBe("uxp");
    expect(result.current.settings.fontSize).toBe(14); // the default, not "huge"
  });

  it("malformed EXEC_RESULT and EXEC_LOG payloads are ignored", () => {
    const { result } = renderHook(() => useConsole());
    fromHost("STATE_RESTORED", {
      entries: [{ requestId: "a", engine: "uxp", input: "1", timestamp: 1 }],
      inputHistory: [],
      settings,
    });
    for (const p of [null, "x", {}, { requestId: 5 }]) fromHost("EXEC_RESULT", p);
    for (const p of [null, { requestId: "a" }, { requestId: "a", log: { parts: 1 } }]) {
      fromHost("EXEC_LOG", p);
    }
    expect(result.current.entries).toEqual([
      { requestId: "a", engine: "uxp", input: "1", timestamp: 1 },
    ]);
  });

  it("an EXEC_RESULT with bad fields is repaired onto its entry", () => {
    const { result } = renderHook(() => useConsole());
    fromHost("STATE_RESTORED", {
      entries: [{ requestId: "a", engine: "uxp", input: "1", timestamp: 1 }],
      inputHistory: [],
      settings,
    });
    fromHost("EXEC_LOG", { requestId: "a", log: { level: "shout", parts: [{}] } });
    expect(result.current.entries[0].liveLogs).toEqual([
      { level: "log", parts: [{ dataType: "UKN", response: "(malformed value)" }] },
    ]);
    fromHost("EXEC_RESULT", { requestId: "a", ok: true, result: { dataType: "STRING" } });
    expect(result.current.entries[0].result).toMatchObject({
      ok: true,
      logs: [],
      result: { dataType: "UKN", response: "(malformed value)" },
    });
    expect(result.current.entries[0].liveLogs).toBeUndefined();
  });

  it("a repaired malformed result renders instead of crashing the entry", () => {
    const result = toExecuteResult({
      requestId: "a",
      ok: false,
      logs: [{ level: "error", parts: [{ dataType: "ERROR", response: "not an object" }] }],
      error: { dataType: "OBJECT", response: { k: { dataType: "FUNCTION", response: 3 } } },
    });
    expect(result).not.toBeNull();
    const entry = { requestId: "a", engine: "uxp" as const, input: "1", timestamp: 1 };
    render(<OutputEntry entry={{ ...entry, result: result! }} />);
    expect(document.querySelector('[data-entry="a"]')).toHaveAttribute("data-state", "error");
    expect(screen.getAllByText(/malformed value/).length).toBeGreaterThan(0);
  });
});
