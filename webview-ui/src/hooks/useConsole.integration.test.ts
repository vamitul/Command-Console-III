import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { installMockHost, uninstallMockHost } from "../dev/mock-host";
import { useConsole } from "./useConsole";
import { transpileForExtendScript } from "../utils/es-transpile";

/** These run real execute() calls through the mock host, with the Babel step for ExtendScript. */

async function runCommand(
  result: { current: ReturnType<typeof useConsole> },
  code: string,
): Promise<void> {
  act(() => result.current.execute(code));
  // execute() does nothing while a command runs, so wait for this one to finish.
  await waitFor(() => expect(result.current.running).toBe(false));
}

async function freshConsole() {
  const { result } = renderHook(() => useConsole());
  // The mock host restores its fixture entries: clear them to start from an empty console.
  await waitFor(() => expect(result.current.settings).toBeTruthy());
  act(() => result.current.clearDisplay(["extendscript", "uxp"]));
  return result;
}

describe("useConsole — client-side cap + trim notice (real bridge round-trip)", () => {
  // The first ExtendScript command loads @babel/standalone (several MB), which under load can
  // outlast waitFor's timeout. Load it once here, with a longer one.
  beforeAll(async () => {
    const warmed = await transpileForExtendScript("0");
    expect(warmed.ok).toBe(true);
  }, 60_000);

  beforeEach(() => {
    installMockHost({ latencyMs: 0, persist: false, toolbar: false });
  });
  afterEach(() => {
    uninstallMockHost();
  });

  it("never trims below the cap when history stays under it", async () => {
    const result = await freshConsole();
    act(() => result.current.persistSettings({ ...result.current.settings, maxEntries: 100 }));

    for (let i = 0; i < 3; i++) {
      await runCommand(result, `${i}`);
    }

    expect(result.current.entries.filter((e) => e.kind === "notice")).toHaveLength(0);
    expect(result.current.entries).toHaveLength(3);
  });

  it("caps at maxEntries, oldest first, and shows the trim notice once it kicks in", async () => {
    const result = await freshConsole();
    // Large enough for the notice to survive the commands that follow it.
    act(() => result.current.persistSettings({ ...result.current.settings, maxEntries: 5 }));

    for (let i = 0; i < 7; i++) {
      await runCommand(result, `${i}`);
    }

    expect(result.current.entries.length).toBeLessThanOrEqual(6); // cap + at most one notice
    const notices = result.current.entries.filter((e) => e.kind === "notice");
    expect(notices).toHaveLength(1);

    const realCommands = result.current.entries.filter((e) => e.kind !== "notice");
    expect(realCommands[realCommands.length - 1].input).toBe("6");
  });

  it(
    "never shows the notice a second time, even after it scrolls out of an " +
      "aggressively small cap — tracked across the WHOLE run, not just the final snapshot",
    async () => {
      const result = await freshConsole();
      act(() => result.current.persistSettings({ ...result.current.settings, maxEntries: 3 }));

      const noticeIdsEverSeen = new Set<string>();
      for (let i = 0; i < 12; i++) {
        await runCommand(result, `${i}`);
        for (const e of result.current.entries) {
          if (e.kind === "notice") noticeIdsEverSeen.add(e.requestId);
        }
      }

      expect(noticeIdsEverSeen.size).toBe(1);
      expect(result.current.entries.length).toBeLessThanOrEqual(4);
    },
  );
});

describe("useConsole — the nesting-depth setting (real bridge round-trip)", () => {
  beforeEach(() => {
    installMockHost({ latencyMs: 0, persist: false, toolbar: false });
  });
  afterEach(() => {
    uninstallMockHost();
  });

  const depthOf = (env: unknown): number => {
    let n = 0;
    let e = env as { dataType: string; response: unknown[] } | undefined;
    while (e && e.dataType === "ARRAY") {
      n++;
      e = e.response[0] as typeof e;
    }
    return n;
  };

  it("a changed maxDepth reaches the next command, and restores after a remount", async () => {
    const result = await freshConsole();
    act(() => result.current.persistSettings({ ...result.current.settings, maxDepth: 2 }));
    await runCommand(result, "[[[[[1]]]]]");
    const last = result.current.entries[result.current.entries.length - 1];
    expect(last.input).toBe("[[[[[1]]]]]");
    expect(depthOf(last.result?.result)).toBe(2);
    expect(JSON.stringify(last.result?.result)).toContain("NTD");

    const { result: again } = renderHook(() => useConsole());
    await waitFor(() => expect(again.current.settings.maxDepth).toBe(2));
  });
});

function walkHistory(result: { current: ReturnType<typeof useConsole> }): string[] {
  const seen: string[] = [];
  let last: string | null = null;
  for (let i = 0; i < 50; i++) {
    let value: string | null = null;
    act(() => {
      value = result.current.historyPrev();
    });
    if (value === null || value === last) break;
    seen.push(value);
    last = value;
  }
  return seen;
}

async function reloaded() {
  const { result } = renderHook(() => useConsole());
  // STATE_RESTORED arrives over window.postMessage: give it a turn.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  return result;
}

const inputs = (entries: { input: string; requestId: string }[]) =>
  entries.filter((e) => !e.requestId.startsWith("sys-")).map((e) => e.input);

describe("useConsole — meta-commands, the filter and the caps (real bridge round-trip)", () => {
  beforeEach(() => {
    installMockHost({ latencyMs: 0, persist: false, toolbar: false });
  });
  afterEach(() => {
    uninstallMockHost();
  });

  async function oneOfEach() {
    const result = await freshConsole();
    act(() => result.current.clearInputHistory());
    await runCommand(result, "'es-1'");
    act(() => result.current.setEngine("uxp"));
    await runCommand(result, "'uxp-1'");
    act(() => result.current.setEngine("extendscript"));
    return result;
  }

  it(":cls clears only the active engine, and stays cleared after a reload", async () => {
    const result = await oneOfEach();
    await runCommand(result, ":cls");
    expect(inputs(result.current.entries)).toEqual(["'uxp-1'"]);
    expect(inputs((await reloaded()).current.entries)).toEqual(["'uxp-1'"]);
  });

  it.for([
    ["all", []],
    ["uxp", ["'es-1'"]],
    ["es", ["'uxp-1'"]],
    ["extendscript", ["'uxp-1'"]],
  ] as const)(":cls %s leaves %j, after a reload too", async ([scope, left]) => {
    const result = await oneOfEach();
    await runCommand(result, `:cls ${scope}`);
    expect(inputs(result.current.entries)).toEqual(left);
    expect(inputs((await reloaded()).current.entries)).toEqual(left);
  });

  it.for(["bogus", "ES", "both"])(
    ":cls %s is refused with a notice, clearing nothing",
    async (scope) => {
      const result = await oneOfEach();
      await runCommand(result, `:cls ${scope}`);
      expect(inputs(result.current.entries)).toEqual(["'es-1'", "'uxp-1'"]);
      const notice = result.current.entries[result.current.entries.length - 1];
      expect(notice.requestId).toMatch(/^sys-/);
      expect(notice.result?.result?.response).toBe(`Unknown :cls scope "${scope}" — see :help`);
      // The notice exists only in the page, so a reload does not bring it back.
      const again = await reloaded();
      expect(again.current.entries.some((e) => e.requestId.startsWith("sys-"))).toBe(false);
      expect(inputs(again.current.entries)).toEqual(["'es-1'", "'uxp-1'"]);
    },
  );

  it(":cls on an engine with no entries is a no-op, not an error", async () => {
    const result = await freshConsole();
    await runCommand(result, ":cls uxp");
    expect(result.current.entries).toEqual([]);
  });

  it(":help lists every meta-command and the keys, and is never sent or recorded", async () => {
    const result = await oneOfEach();
    await runCommand(result, ":help");
    const help = result.current.entries[result.current.entries.length - 1];
    expect(help.requestId).toMatch(/^sys-/);
    const text = help.result?.result?.response as string;
    // The version comes first.
    expect(text.split("\n")[0]).toBe(`Command Console III ${__CC3_VERSION__}`);
    for (const part of [":cls all", ":cls uxp | es", ":history clear", ":reset", "Shift+Enter"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain("Ctrl+");
    expect(walkHistory(result)[0]).toBe("'uxp-1'");
    expect(inputs((await reloaded()).current.entries)).toEqual(["'es-1'", "'uxp-1'"]);
  });

  it(":history clear empties the input history, and it stays empty after a reload", async () => {
    const result = await oneOfEach();
    expect(walkHistory(result)).toEqual(["'uxp-1'", "'es-1'"]);
    await runCommand(result, ":history clear");
    expect(walkHistory(result)).toEqual([]);
    expect(inputs(result.current.entries)).toEqual(["'es-1'", "'uxp-1'"]);
    expect(walkHistory(await reloaded())).toEqual([]);
  });

  it(":history clear on an empty history is a no-op, not an error", async () => {
    const result = await freshConsole();
    act(() => result.current.clearInputHistory());
    await runCommand(result, ":history clear");
    await runCommand(result, ":history clear");
    expect(walkHistory(result)).toEqual([]);
    expect(result.current.entries).toEqual([]);
  });

  it(":history alone is not the meta-command: it runs as code and clears nothing", async () => {
    const result = await oneOfEach();
    await runCommand(result, ":history");
    const last = result.current.entries[result.current.entries.length - 1];
    expect(last.input).toBe(":history");
    expect(last.result?.ok).toBe(false);
    expect(walkHistory(result)).toEqual([":history", "'uxp-1'", "'es-1'"]);
  });

  it("the filter is view-only: an engine with no entries shows none, and Enter's engine is unchanged", async () => {
    const result = await freshConsole();
    await runCommand(result, "'es-only'");
    act(() => result.current.setDisplayFilter("uxp"));
    expect(result.current.visibleEntries).toEqual([]);
    expect(result.current.settings.engine).toBe("extendscript");
    await runCommand(result, "'still es'");
    expect(result.current.visibleEntries).toEqual([]);
    expect(result.current.entries.map((e) => e.engine)).toEqual(["extendscript", "extendscript"]);
    act(() => result.current.setDisplayFilter("all"));
    expect(inputs(result.current.visibleEntries)).toEqual(["'es-only'", "'still es'"]);
  });

  it("a filter on the active engine follows an engine switch; All stays All", async () => {
    const result = await freshConsole();
    act(() => result.current.setDisplayFilter("extendscript"));
    act(() => result.current.setEngine("uxp"));
    expect(result.current.displayFilter).toBe("uxp");
    act(() => result.current.setDisplayFilter("all"));
    act(() => result.current.setEngine("extendscript"));
    expect(result.current.displayFilter).toBe("all");
  });

  it("lowering Max entries takes effect on the next command, with the notice", async () => {
    const result = await freshConsole();
    for (let i = 0; i < 8; i++) await runCommand(result, `${i}`);
    act(() => result.current.persistSettings({ ...result.current.settings, maxEntries: 5 }));
    // A lower cap drops nothing until something is added.
    expect(result.current.entries).toHaveLength(8);
    await runCommand(result, "8");
    expect(inputs(result.current.entries)).toEqual(["4", "5", "6", "7", "8"]);
    expect(result.current.entries.filter((e) => e.kind === "notice")).toHaveLength(1);
    // Raising it again drops nothing more, and brings nothing back.
    act(() => result.current.persistSettings({ ...result.current.settings, maxEntries: 100 }));
    await runCommand(result, "9");
    expect(inputs(result.current.entries)).toEqual(["4", "5", "6", "7", "8", "9"]);
  });

  it("lowering Max history takes effect on the next command", async () => {
    const result = await freshConsole();
    act(() => result.current.clearInputHistory());
    for (let i = 0; i < 6; i++) await runCommand(result, `'h${i}'`);
    act(() => result.current.persistSettings({ ...result.current.settings, maxHistory: 3 }));
    await runCommand(result, "'h6'");
    expect(walkHistory(result)).toEqual(["'h6'", "'h5'", "'h4'"]);
  });

  it("a command sent while one is running is not run", async () => {
    const result = await freshConsole();
    act(() => result.current.execute("'first'"));
    expect(result.current.running).toBe(true);
    act(() => result.current.execute("'second'"));
    await waitFor(() => expect(result.current.running).toBe(false));
    expect(inputs(result.current.entries)).toEqual(["'first'"]);
  });

  // test/indesign/session.test.ts covers the engine's side.
  it(":reset runs as a command with the reset flag, and echoes 'session reset'", async () => {
    const sent: unknown[] = [];
    const host = (window as unknown as { uxpHost: { postMessage: (m: unknown) => void } }).uxpHost;
    const post = host.postMessage.bind(host);
    host.postMessage = (m) => {
      sent.push(m);
      post(m);
    };
    const result = await freshConsole();
    await runCommand(result, ":reset");
    await runCommand(result, "1");
    const executes = sent.filter((m) => (m as { action: string }).action === "EXECUTE") as {
      payload: { input: string; code: string; resetSession?: boolean };
    }[];
    expect(executes.map((m) => m.payload)).toMatchObject([
      { input: ":reset", code: "'session reset'", resetSession: true },
      { input: "1" },
    ]);
    expect(executes[1].payload.resetSession).toBeUndefined();
    const last = result.current.entries.filter((e) => e.input === ":reset")[0];
    expect(last.result?.result).toEqual({ dataType: "STRING", response: "session reset" });
  });

  it("sends helperEndLine only for a transpiled ES command with helpers", async () => {
    const sent: unknown[] = [];
    const host = (window as unknown as { uxpHost: { postMessage: (m: unknown) => void } }).uxpHost;
    const post = host.postMessage.bind(host);
    host.postMessage = (m) => {
      sent.push(m);
      post(m);
    };
    const result = await freshConsole();
    const withHelpers = ["class G {}", "G();"].join("\n");
    await runCommand(result, withHelpers); // Babel on, helpers: 1
    await runCommand(result, "1"); // Babel on, no helpers
    act(() =>
      result.current.persistSettings({ ...result.current.settings, transpileBypass: true }),
    );
    await runCommand(result, withHelpers); // bypass: sent as typed
    act(() =>
      result.current.persistSettings({ ...result.current.settings, transpileBypass: false }),
    );
    act(() => result.current.setEngine("uxp"));
    await runCommand(result, withHelpers); // UXP: never transpiled
    const executes = sent.filter((m) => (m as { action: string }).action === "EXECUTE") as {
      payload: { code: string; helperEndLine?: number };
    }[];
    expect(executes.map((m) => m.payload.helperEndLine)).toEqual([
      1,
      undefined,
      undefined,
      undefined,
    ]);
    expect(executes[0].payload.code.split("\n")[1]).toBe("G();");
    expect(executes[2].payload.code).toBe(withHelpers);
    expect(executes.slice(1).every((m) => !("helperEndLine" in m.payload))).toBe(true);
  });
});

// In a dev build StrictMode calls a state updater twice. A once-only flag set inside the updater
// would make the second call lose the trim notice.
describe("useConsole under StrictMode", () => {
  beforeEach(() => {
    installMockHost({ latencyMs: 0, persist: false, toolbar: false });
  });
  afterEach(() => {
    uninstallMockHost();
  });

  it("the trim notice shows, once", { tags: ["regression"] }, async () => {
    const { result } = renderHook(() => useConsole(), { wrapper: StrictMode });
    await waitFor(() => expect(result.current.settings).toBeTruthy());
    act(() => result.current.clearDisplay(["extendscript", "uxp"]));
    act(() => result.current.persistSettings({ ...result.current.settings, maxEntries: 3 }));
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      await runCommand(result, `${i}`);
      for (const e of result.current.entries) if (e.kind === "notice") seen.add(e.requestId);
    }
    expect(seen.size).toBe(1);
  });
});

// The mock host raises the hint for a UXP command that returns a Promise, as the real host does
// (CC3-T48).
describe("useConsole — toasts a result raises", () => {
  beforeEach(() => {
    installMockHost({ latencyMs: 0, persist: false, toolbar: false });
  });
  afterEach(() => {
    uninstallMockHost();
  });

  async function consoleOn(engine: "uxp" | "extendscript") {
    const onToast = vi.fn();
    const { result } = renderHook(() => useConsole({ onToast }));
    await waitFor(() => expect(result.current.settings).toBeTruthy());
    act(() =>
      result.current.persistSettings({ ...result.current.settings, engine, transpileBypass: true }),
    );
    return { result, onToast };
  }

  it("a UXP command returning a Promise raises the hint", async () => {
    const { result, onToast } = await consoleOn("uxp");
    await runCommand(result, "Promise.resolve(1)");
    expect(onToast).toHaveBeenCalledExactlyOnceWith("uxp-returned-promise");
  });

  it("a UXP command returning a plain value raises nothing", async () => {
    const { result, onToast } = await consoleOn("uxp");
    await runCommand(result, "1 + 1");
    expect(onToast).not.toHaveBeenCalled();
  });

  it("an ES command returning a Promise raises nothing", async () => {
    const { result, onToast } = await consoleOn("extendscript");
    await runCommand(result, "Promise.resolve(1)");
    expect(onToast).not.toHaveBeenCalled();
  });
});

// onResult gets each result of this session's commands with the command as typed, for the toast
// about a guessed enum. Restored history never reaches it.
describe("useConsole — onResult", () => {
  beforeEach(() => {
    installMockHost({ latencyMs: 0, persist: false, toolbar: false });
  });
  afterEach(() => {
    uninstallMockHost();
  });

  it("gets the result and the command as typed", async () => {
    const onResult = vi.fn();
    const { result } = renderHook(() => useConsole({ onResult }));
    await waitFor(() => expect(result.current.settings).toBeTruthy());
    act(() => result.current.persistSettings({ ...result.current.settings, engine: "uxp" }));
    await runCommand(result, "6 * 7");
    expect(onResult).toHaveBeenCalledOnce();
    const [res, input] = onResult.mock.calls[0];
    expect(input).toBe("6 * 7");
    expect(res.result).toEqual({ dataType: "NUMBER", response: 42 });
  });

  it("a console command the page answers itself reaches nothing (negative)", async () => {
    const onResult = vi.fn();
    const { result } = renderHook(() => useConsole({ onResult }));
    await waitFor(() => expect(result.current.settings).toBeTruthy());
    act(() => result.current.execute(":help"));
    expect(onResult).not.toHaveBeenCalled();
  });
});
