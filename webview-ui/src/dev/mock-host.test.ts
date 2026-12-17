import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { installMockHost, uninstallMockHost } from "./mock-host";
import { CommClientBridge } from "../utils/comm-bridge";
import { makeFixtureState } from "./fixtures";
import { toExecuteResult } from "../../../types/guards";
import type { ConsoleState, ExecuteResult, ID_to_UI, UI_to_ID } from "../../../types/messages";

function waitFor<T>(check: () => T | undefined, timeoutMs = 1000): Promise<T> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const value = check();
      if (value !== undefined) return resolve(value);
      if (Date.now() - started > timeoutMs) return reject(new Error("waitFor timed out"));
      setTimeout(tick, 5);
    };
    tick();
  });
}

describe("mock host (driven through the real client bridge)", () => {
  let bridge: CommClientBridge<ID_to_UI, UI_to_ID>;

  beforeEach(() => {
    installMockHost({ latencyMs: 0, persist: false, toolbar: false });
    bridge = new CommClientBridge<ID_to_UI, UI_to_ID>();
  });

  afterEach(() => {
    uninstallMockHost();
  });

  it("installs window.uxpHost so sendToClient works outside UXP", () => {
    expect("uxpHost" in window).toBe(true);
    expect(() => bridge.sendToClient("PING")).not.toThrow();
  });

  it("answers RESTORE_STATE with fixture state covering both engines", async () => {
    let restored: ConsoleState | undefined;
    bridge.registerReceiver("STATE_RESTORED", (state) => {
      restored = state;
    });
    bridge.sendToClient("RESTORE_STATE");
    const state = await waitFor(() => restored);
    expect(state.entries.length).toBeGreaterThan(10);
    expect(state.inputHistory.length).toBeGreaterThan(5);
    const engines = new Set(state.entries.map((e) => e.engine));
    expect(engines.has("uxp")).toBe(true);
    expect(engines.has("extendscript")).toBe(true);
    const json = JSON.stringify(state.entries);
    const kinds = ["ENUM", "NATIVE", "COLLECTION", "ERROR", "NTD", "ARRAY", "OBJECT"];
    // CC3-T49's kinds: each one's colour is tuned in the harness.
    kinds.push("MAP", "SET", "PROMISE", "FILE", "FOLDER", "XML", "UNITVALUE", "REFLINFO");
    kinds.push("BIGINT", "SYMBOL", "INSTANCE", "REFLECTION");
    for (const kind of kinds) {
      expect(json).toContain(`"${kind}"`);
    }
  });

  // The UI reads every result through the bridge's guard (toExecuteResult); an unknown
  // kind shows as "(malformed value)". The fixtures must all pass it.
  it("every fixture value passes the bridge's guard unchanged", () => {
    for (const entry of makeFixtureState().entries) {
      if (!entry.result) continue;
      expect(toExecuteResult(entry.result), entry.input).toEqual(entry.result);
    }
  });

  it("evaluates an EXECUTE round-trip and echoes a real result", async () => {
    let result: ExecuteResult | undefined;
    bridge.registerReceiver("EXEC_RESULT", (r) => {
      result = r;
    });
    bridge.sendToClient("EXECUTE", {
      requestId: "req-1",
      engine: "extendscript",
      code: "6 * 7",
      input: "6 * 7",
    });
    const r = await waitFor(() => result);
    expect(r.requestId).toBe("req-1");
    expect(r.ok).toBe(true);
    expect(r.result).toEqual({ dataType: "NUMBER", response: 42 });
  });

  it("a UXP run that never settles answers only Stop waiting, abandoned", async () => {
    const results: ExecuteResult[] = [];
    bridge.registerReceiver("EXEC_RESULT", (r) => {
      results.push(r);
    });
    const code = "await new Promise(() => {})";
    bridge.sendToClient("EXECUTE", { requestId: "s1", engine: "uxp", code, input: code });
    await new Promise((r) => setTimeout(r, 20));
    expect(results).toEqual([]);
    bridge.sendToClient("STOP_WAITING", { requestId: "other" }); // not the run in flight
    await new Promise((r) => setTimeout(r, 20));
    expect(results).toEqual([]);
    bridge.sendToClient("STOP_WAITING", { requestId: "s1" });
    const [result] = await waitFor(() => (results.length > 0 ? results : undefined));
    expect(result).toMatchObject({ requestId: "s1", ok: false, abandoned: true });
    expect(toExecuteResult(result)).toEqual(result);
  });

  it("serializes a thrown error as an ERROR result, never an exception", async () => {
    let result: ExecuteResult | undefined;
    bridge.registerReceiver("EXEC_RESULT", (r) => {
      result = r;
    });
    bridge.sendToClient("EXECUTE", {
      requestId: "req-2",
      engine: "uxp",
      code: "(() => { throw new Error('mock boom'); })()",
      input: "throw it",
    });
    const r = await waitFor(() => result);
    expect(r.ok).toBe(false);
    expect(r.error?.dataType).toBe("ERROR");
    expect(JSON.stringify(r.error)).toContain("mock boom");
  });

  it("streams EXEC_LOG lines for console.log calls before the result lands", async () => {
    const logs: unknown[] = [];
    let result: ExecuteResult | undefined;
    bridge.registerReceiver("EXEC_LOG", (payload) => {
      logs.push(payload);
    });
    bridge.registerReceiver("EXEC_RESULT", (r) => {
      result = r;
    });
    bridge.sendToClient("EXECUTE", {
      requestId: "req-3",
      engine: "uxp",
      code: "console.log('streamed', 1); console.log('streamed', 2); 'done'",
      input: "log twice",
    });
    const r = await waitFor(() => result);
    expect(r.ok).toBe(true);
    expect(logs.length).toBeGreaterThanOrEqual(2);
    expect(r.logs.length).toBeGreaterThanOrEqual(2);
  });

  it("records executed commands into state (RESTORE_STATE reflects them)", async () => {
    let result: ExecuteResult | undefined;
    bridge.registerReceiver("EXEC_RESULT", (r) => {
      result = r;
    });
    bridge.sendToClient("EXECUTE", {
      requestId: "req-4",
      engine: "uxp",
      code: "'persist me'",
      input: "'persist me'",
    });
    await waitFor(() => result);

    let restored: ConsoleState | undefined;
    bridge.registerReceiver("STATE_RESTORED", (state) => {
      restored = state;
    });
    bridge.sendToClient("RESTORE_STATE");
    const state = await waitFor(() => restored);
    expect(state.entries[state.entries.length - 1].requestId).toBe("req-4");
    expect(state.inputHistory[state.inputHistory.length - 1]).toBe("'persist me'");
  });

  it("handles both clear commands independently", async () => {
    bridge.sendToClient("CLEAR_DISPLAY", { engines: ["uxp", "extendscript"] });
    bridge.sendToClient("CLEAR_INPUT_HISTORY");
    let restored: ConsoleState | undefined;
    bridge.registerReceiver("STATE_RESTORED", (state) => {
      restored = state;
    });
    bridge.sendToClient("RESTORE_STATE");
    const state = await waitFor(() => restored);
    expect(state.entries).toEqual([]);
    expect(state.inputHistory).toEqual([]);
  });

  it("answers PANEL_READY with the theme and the selection, as the host does", async () => {
    let theme: string | undefined;
    let selection: string | null | undefined;
    bridge.registerReceiver("THEME_CHANGED", (t) => {
      theme = t;
    });
    bridge.registerReceiver("SELECTION_CHANGED", (s) => {
      selection = s;
    });
    bridge.sendToClient("PANEL_READY");
    expect(["darkest", "dark", "light", "lightest"]).toContain(await waitFor(() => theme));
    expect(selection).toBe("TextFrame");
  });

  it("does not answer RESTORE_STATE with the theme: the host does not either (negative)", async () => {
    let theme: string | undefined;
    let restored = false;
    bridge.registerReceiver("THEME_CHANGED", (t) => {
      theme = t;
    });
    bridge.registerReceiver("STATE_RESTORED", () => {
      restored = true;
    });
    bridge.sendToClient("RESTORE_STATE");
    await waitFor(() => restored);
    expect(theme).toBeUndefined();
  });
});
