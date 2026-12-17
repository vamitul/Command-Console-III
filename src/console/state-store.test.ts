import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createFileIO,
  createStateStore,
  defaultSettings,
  FALLBACK_FOLDER,
  INTERRUPTED_MESSAGE,
  type FileSystem,
  type StateFile,
  type StateIO,
} from "./state-store";
import type { ConsoleEntry, ExecuteResult } from "../../types/messages";
import SAMPLE_JSX from "../../samples/init.jsx?raw";
import SAMPLE_IDJS from "../../samples/init.idjs?raw";

const INIT_DONE = { initExtendscript: "", initUxp: "" } as const;

type Files = Partial<Record<StateFile | "legacy", string>>;

function split(raw: string): Files {
  try {
    const { entries, inputHistory, settings } = JSON.parse(raw);
    return {
      console: JSON.stringify({ entries, inputHistory }),
      settings: JSON.stringify(settings),
    };
  } catch {
    return { console: raw, settings: raw };
  }
}

/** A string is a whole state, as `console.json` and `settings.json` held it in older versions. */
function memoryIO(initial: string | Files | null = null) {
  const io: StateIO & {
    files: Files;
    data: string | null;
    writeCount: number;
    /** The operations in order: `log` is a write, `log+` an append, `-console` a delete. */
    written: string[];
    unreadable: Set<StateFile>;
    failing: Set<StateFile>;
  } = {
    files: typeof initial === "string" ? split(initial) : { ...initial },
    data: null,
    writeCount: 0,
    written: [],
    unreadable: new Set(),
    failing: new Set(),
    read: (file) => (io.unreadable.has(file) ? null : (io.files[file] ?? null)),
    exists: (file) => io.unreadable.has(file) || io.files[file] !== undefined,
    readLegacy: () => io.files.legacy ?? null,
    write(file, data) {
      if (!io.failing.has(file)) io.files[file] = data;
      io.data = data;
      io.writeCount++;
      io.written.push(file);
    },
    append(file, data) {
      io.files[file] = (io.files[file] ?? "") + data;
      io.data = data;
      io.writeCount++;
      io.written.push(`${file}+`);
    },
    remove(file) {
      delete io.files[file];
      io.written.push(`-${file}`);
    },
  };
  return io;
}

/** A store on `io` with the counters reset after its load, which may compact or migrate. */
function loaded(io: ReturnType<typeof memoryIO>) {
  const store = createStateStore(io);
  io.writeCount = 0;
  io.written.length = 0;
  io.data = null;
  return store;
}

const logOf = (entries: ConsoleEntry[], history: string[] = []) =>
  [
    ...entries.map((e) => JSON.stringify({ e })),
    ...history.map((h) => JSON.stringify({ h })),
    JSON.stringify({ compacted: entries.length + history.length }),
  ].join("\n") + "\n";

const records = (text: string | undefined) =>
  (text ?? "")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);

function makeEntry(id: string): ConsoleEntry {
  return { requestId: id, engine: "extendscript", input: `code-${id}`, timestamp: 1 };
}

function makeResult(id: string): ExecuteResult {
  return {
    requestId: id,
    engine: "extendscript",
    ok: true,
    result: { dataType: "NUMBER", response: 2 },
    logs: [],
    durationMs: 5,
  };
}

describe("createStateStore", () => {
  it("starts from defaults when no state file exists, the samples as the init scripts", () => {
    const store = createStateStore(memoryIO());
    expect(store.getState()).toEqual({
      entries: [],
      inputHistory: [],
      settings: { ...defaultSettings, initScripts: { extendscript: SAMPLE_JSX, uxp: SAMPLE_IDJS } },
    });
  });

  it("starts from defaults when the state file is corrupt", () => {
    const store = createStateStore(memoryIO("{not json"));
    expect(store.getState().settings).toEqual(defaultSettings);
  });

  it("round-trips entries, history and settings through the file", () => {
    vi.useFakeTimers();
    const io = memoryIO();
    const store = createStateStore(io);
    store.recordEntry(makeEntry("a"), true);
    store.recordResult(makeResult("a"));
    vi.runAllTimers(); // the result's debounced write
    vi.useRealTimers();
    store.updateSettings({ ...defaultSettings, engine: "uxp", fontSize: 14 });

    const restored = createStateStore(memoryIO(io.files)).getState();
    expect(restored.entries).toHaveLength(1);
    expect(restored.entries[0].result?.ok).toBe(true);
    expect(restored.inputHistory).toEqual(["code-a"]);
    expect(restored.settings.engine).toBe("uxp");
    expect(restored.settings.fontSize).toBe(14);
  });

  it("fills in fields missing from an older state file", () => {
    const stale = JSON.stringify({ settings: { engine: "uxp" } });
    const state = createStateStore(memoryIO(stale)).getState();
    expect(state.entries).toEqual([]);
    expect(state.inputHistory).toEqual([]);
    expect(state.settings).toEqual({ ...defaultSettings, engine: "uxp" });
  });

  it("attaches results to their entry and ignores results for cleared entries", () => {
    const store = createStateStore(memoryIO());
    store.recordEntry(makeEntry("a"));
    store.clearEntries();
    store.recordResult(makeResult("a")); // must not throw or resurrect
    expect(store.getState().entries).toEqual([]);
  });

  it("collapses consecutive duplicate history inputs", () => {
    const store = createStateStore(memoryIO());
    store.recordEntry({ ...makeEntry("a"), input: "same" }, true);
    store.recordEntry({ ...makeEntry("b"), input: "same" }, true);
    expect(store.getState().inputHistory).toEqual(["same"]);
    expect(store.getState().entries).toHaveLength(2); // only the history collapses
  });

  it("defaults both caps to 10,000 (as in Command Console II)", () => {
    expect(defaultSettings.maxEntries).toBe(10_000);
    expect(defaultSettings.maxHistory).toBe(10_000);
  });

  it("persists and restores maxDepth, default 4", () => {
    expect(defaultSettings.maxDepth).toBe(4);
    const io = memoryIO();
    createStateStore(io).updateSettings({ ...defaultSettings, maxDepth: 7 });
    expect(createStateStore(memoryIO(io.files)).getState().settings.maxDepth).toBe(7);
  });

  it.for([0, -1, 2.5, "4", null, 1000])(
    "restores a garbage persisted maxDepth %j as the default 4",
    (d) => {
      const file = JSON.stringify({ settings: { ...defaultSettings, maxDepth: d, fontSize: 18 } });
      const settings = createStateStore(memoryIO(file)).getState().settings;
      expect(settings.maxDepth).toBe(4);
      expect(settings.fontSize).toBe(18);
    },
  );

  it("gives a file from before maxDepth existed the default 4", () => {
    const { maxDepth: _, ...older } = defaultSettings;
    const file = JSON.stringify({ settings: older });
    expect(createStateStore(memoryIO(file)).getState().settings.maxDepth).toBe(4);
  });

  it("a settings update without a cap is stored with the default cap, so nothing is left uncapped", () => {
    const { maxEntries: _, maxHistory: __, ...older } = defaultSettings;
    const store = createStateStore(memoryIO());
    store.updateSettings(older as typeof defaultSettings);
    expect(store.getSettings()).toMatchObject({ maxEntries: 10_000, maxHistory: 10_000 });
  });

  it("caps entries/history at the CONFIGURED value, not a fixed 100", () => {
    const store = createStateStore(memoryIO());
    store.updateSettings({ ...defaultSettings, maxEntries: 5, maxHistory: 5 });
    for (let i = 0; i < 12; i++)
      store.recordEntry({ ...makeEntry(`e-${i}`), input: `cmd-${i}` }, true);

    const entries = store.getState().entries;
    expect(entries).toHaveLength(5);
    expect(entries[0].requestId).toBe("e-7");
    expect(entries[4].requestId).toBe("e-11");

    const history = store.getState().inputHistory;
    expect(history).toHaveLength(5);
    expect(history[history.length - 1]).toBe("cmd-11");
  });

  it("stays uncapped below a generous default-sized cap (100 well under 10,000)", () => {
    const store = createStateStore(memoryIO());
    for (let i = 0; i < 100; i++) store.recordEntry(makeEntry(`e-${i}`));
    expect(store.getState().entries).toHaveLength(100);
  });

  it("re-trims immediately when settings LOWER a cap below the current length", () => {
    const store = createStateStore(memoryIO());
    for (let i = 0; i < 10; i++) store.recordEntry(makeEntry(`e-${i}`));
    expect(store.getState().entries).toHaveLength(10);

    store.updateSettings({ ...defaultSettings, maxEntries: 3 });
    const entries = store.getState().entries;
    expect(entries).toHaveLength(3);
    expect(entries.map((e) => e.requestId)).toEqual(["e-7", "e-8", "e-9"]);
  });

  it("clears entries and history independently", () => {
    const io = memoryIO();
    const store = createStateStore(io);
    store.recordEntry(makeEntry("a"), true);

    store.clearEntries();
    expect(store.getState().entries).toEqual([]);
    expect(store.getState().inputHistory).toEqual(["code-a"]);
    expect(createStateStore(memoryIO(io.files)).getState().entries).toEqual([]);

    store.clearHistory();
    expect(store.getState().inputHistory).toEqual([]);
    expect(createStateStore(memoryIO(io.files)).getState().inputHistory).toEqual([]);
  });

  it("clears entries per engine scope, leaving the other engine's history intact", () => {
    const io = memoryIO();
    const store = createStateStore(io);
    store.recordEntry(makeEntry("a")); // extendscript
    store.recordEntry({ ...makeEntry("b"), engine: "uxp" });
    store.recordEntry(makeEntry("c")); // extendscript

    store.clearEntries(["extendscript"]);
    expect(store.getState().entries.map((e) => e.requestId)).toEqual(["b"]);
    expect(
      createStateStore(memoryIO(io.files))
        .getState()
        .entries.map((e) => e.requestId),
    ).toEqual(["b"]);

    store.clearEntries(["uxp"]);
    expect(store.getState().entries).toEqual([]);
  });
});

describe("createStateStore — appends, not rewrites", () => {
  it(
    "recordEntry writes THROUGH immediately — the crash-forensics guarantee " +
      "(a command that hard-crashes InDesign is still in restored history) " +
      "must not depend on a timer that a crash could pre-empt",
    () => {
      const io = memoryIO();
      const store = loaded(io);
      store.recordEntry(makeEntry("a"));
      expect(io.writeCount).toBe(1);
      expect(io.data).toContain('"a"');
    },
  );

  it("a user command's entry and history line go to disk in ONE append before it runs", () => {
    const io = memoryIO();
    const store = loaded(io);
    store.recordEntry({ ...makeEntry("a"), input: "risky-command" }, true);
    expect(io.written).toEqual(["log+"]);
    expect(records(io.data!)).toEqual([
      { e: { ...makeEntry("a"), input: "risky-command" } },
      { h: "risky-command" },
    ]);
  });

  it("an entry not for the history leaves the history alone, one append each (negative)", () => {
    const io = memoryIO();
    const store = loaded(io);
    store.recordEntry({ ...makeEntry("a"), input: "agent-code" });
    store.recordEntry({ ...makeEntry("b"), input: "agent-code" }, false);
    expect(io.written).toEqual(["log+", "log+"]);
    expect(store.getState().inputHistory).toEqual([]);
    expect(records(io.files.log).some((r) => "h" in r)).toBe(false);
  });

  it("a command never rewrites the history: what is on disk stays, the append adds only its lines", () => {
    const io = memoryIO();
    const store = loaded(io);
    for (let i = 0; i < 50; i++) store.recordEntry(makeEntry(`e${i}`), true);
    const before = io.files.log!;
    store.recordEntry(makeEntry("next"), true);
    store.recordResult(makeResult("next"));
    expect(io.written.every((w) => w === "log+")).toBe(true);
    expect(io.files.log!.startsWith(before)).toBe(true);
    expect(records(io.files.log!.slice(before.length))).toHaveLength(3);
  });

  it("a result is one append, at once, with no timer to pre-empt", () => {
    const io = memoryIO();
    const store = loaded(io);
    store.recordEntry(makeEntry("a"));
    store.recordResult(makeResult("a"));
    expect(io.written).toEqual(["log+", "log+"]);
    expect(records(io.data!)).toEqual([{ r: makeResult("a") }]);
    expect(createStateStore(memoryIO(io.files)).getState().entries[0]!.result).toEqual(
      makeResult("a"),
    );
  });

  it("a result for an entry cleared meanwhile writes nothing (negative)", () => {
    const io = memoryIO();
    const store = loaded(io);
    store.recordEntry(makeEntry("a"));
    store.clearEntries();
    io.written.length = 0;
    store.recordResult(makeResult("a"));
    expect(io.written).toEqual([]);
  });

  it("the latest result for an entry wins on reload", () => {
    const io = memoryIO();
    const store = loaded(io);
    store.recordEntry(makeEntry("a"));
    store.recordResult(makeResult("a"));
    store.recordResult({ ...makeResult("a"), durationMs: 7 });
    expect(createStateStore(memoryIO(io.files)).getState().entries[0]!.result?.durationMs).toBe(7);
  });

  it("updateSettings writes settings.json alone; :cls and :history clear rewrite the log at once", () => {
    const io = memoryIO();
    const store = loaded(io);
    store.updateSettings({ ...defaultSettings, fontSize: 20 });
    expect(io.written).toEqual(["settings"]);
    io.written.length = 0;
    store.clearHistory();
    expect(io.written).toEqual(["logCopy", "log", "logCopy"]);
    io.written.length = 0;
    store.clearEntries(["uxp"]);
    expect(io.written).toEqual(["logCopy", "log", "logCopy"]);
  });

  it("a compaction writes the copy first, then the log, then empties the copy", () => {
    const io = memoryIO();
    const store = loaded(io);
    store.recordEntry(makeEntry("a"), true);
    const copies: string[] = [];
    const write = io.write;
    io.write = (file, data) => {
      if (file === "log") copies.push(io.files.logCopy ?? "");
      write(file, data);
    };
    store.clearEntries();
    expect(records(copies[0])).toEqual([{ h: "code-a" }, { compacted: 1 }]);
    expect(io.files.logCopy).toBe("");
    expect(records(io.files.log)).toEqual([{ h: "code-a" }, { compacted: 1 }]);
  });

  it("trimmed-away lines are compacted once they outnumber the live ones, not on every command", () => {
    const io = memoryIO();
    const store = loaded(io);
    store.updateSettings({ ...defaultSettings, maxEntries: 2, maxHistory: 2 });
    io.written.length = 0;
    // An entry counts as 2 lines, so 2 entries and 2 history lines make 6 live lines. Compaction
    // starts past 2*6+1000.
    for (let i = 0; i < 600; i++) store.recordEntry(makeEntry(`e${i}`), true);
    const compactions = () => io.written.filter((w) => w === "log").length;
    expect(compactions()).toBe(1);
    expect(io.written.filter((w) => w === "log+")).toHaveLength(600);
    const restored = createStateStore(memoryIO(io.files)).getState();
    expect(restored.entries.map((e) => e.requestId)).toEqual(["e598", "e599"]);
    expect(records(io.files.log).length).toBeLessThan(1013);
  });
});

// For the store, an InDesign restart is a fresh store reading the same files.
describe("createStateStore — a restart", () => {
  const settings = {
    ...defaultSettings,
    engine: "uxp" as const,
    fontSize: 17,
    initScripts: { uxp: "var u = 1;", extendscript: "var e = 2;" },
    undoPerCommand: true,
    transpileBypass: true,
    displayFilter: "all" as const,
    maxDepth: 7,
  };

  it("restores a full 10,000-entry memory and every setting, quickly", () => {
    const entries = Array.from({ length: 10_000 }, (_, i) => ({
      ...makeEntry(`e${i}`),
      result: makeResult(`e${i}`),
    }));
    const inputHistory = Array.from({ length: 10_000 }, (_, i) => `code-${i}`);
    const file = JSON.stringify({ entries, inputHistory, settings });
    const started = performance.now();
    const restored = createStateStore(memoryIO(file)).getState();
    expect(performance.now() - started).toBeLessThan(2000);
    expect(restored.entries).toHaveLength(10_000);
    expect(restored.entries[9_999].requestId).toBe("e9999");
    expect(restored.inputHistory).toHaveLength(10_000);
    expect(restored.settings).toEqual(settings);
  });

  // A file edited by hand, or an older one, can hold a cap that PERSIST_SETTINGS would refuse.
  it.for([2.5, 0, -1, "500", null])(
    "a persisted Max entries and Max history of %j restore as the default, dropping nothing",
    { tags: ["regression"] },
    (cap) => {
      const entries = ["a", "b", "c"].map(makeEntry);
      const file = JSON.stringify({
        entries,
        inputHistory: ["x", "y"],
        settings: { ...settings, maxEntries: cap, maxHistory: cap },
      });
      const restored = createStateStore(memoryIO(file)).getState();
      expect(restored.settings.maxEntries).toBe(10_000);
      expect(restored.settings.maxHistory).toBe(10_000);
      expect(restored.entries).toHaveLength(3);
      expect(restored.inputHistory).toEqual(["x", "y"]);
    },
  );

  it("a valid persisted cap still trims on load", () => {
    const entries = ["a", "b", "c"].map(makeEntry);
    const file = JSON.stringify({
      entries,
      inputHistory: [],
      settings: { ...settings, maxEntries: 2 },
    });
    expect(
      createStateStore(memoryIO(file))
        .getState()
        .entries.map((e) => e.requestId),
    ).toEqual(["b", "c"]);
  });
});

describe("createStateStore — a hand-edited or damaged file", () => {
  const REGRESSION = { tags: ["regression"] };

  it(
    "repairs each settings field on its own: an init script that is not a string is empty",
    REGRESSION,
    () => {
      const io = memoryIO({
        settings: JSON.stringify({
          engine: "javascript",
          fontSize: "big",
          initScripts: { uxp: "var u = 1;", extendscript: 5 },
          undoPerCommand: "no",
          transpileBypass: 1,
          displayFilter: "everything",
          ligatures: "yes",
        }),
      });
      const settings = createStateStore(io).getSettings();
      // Not a string, so no script: its file gets the sample, as for an empty one.
      expect(settings.initScripts).toEqual({ uxp: "var u = 1;", extendscript: SAMPLE_JSX });
      expect(settings.engine).toBe("extendscript");
      expect(settings.fontSize).toBe(defaultSettings.fontSize);
      // The string "no" is truthy: kept as it is, it would turn undo per command on.
      expect(settings.undoPerCommand).toBe(false);
      expect(settings.transpileBypass).toBe(false);
      expect(settings.displayFilter).toBe(defaultSettings.displayFilter);
      expect(settings.ligatures).toBe(false);
    },
  );

  it("keeps every valid field of a good file as it is", () => {
    const stored = {
      ...defaultSettings,
      engine: "uxp" as const,
      fontSize: 18,
      initScripts: { uxp: "a", extendscript: "b" },
      undoPerCommand: true,
      allowAgents: true,
      contrast: "high" as const,
    };
    const io = memoryIO({ settings: JSON.stringify(stored) });
    expect(createStateStore(io).getSettings()).toEqual(stored);
  });

  it(
    "drops entries and history lines that are not ones, and the rest still work",
    REGRESSION,
    () => {
      const good = { ...makeEntry("a"), result: makeResult("a") };
      const io = memoryIO({
        console: JSON.stringify({
          entries: [null, 7, { requestId: 3, engine: "uxp", input: "x" }, { requestId: "b" }, good],
          inputHistory: ["x", 5, null, "y"],
        }),
      });
      const store = createStateStore(io);
      expect(store.getState().entries).toEqual([good]);
      expect(store.getState().inputHistory).toEqual(["x", "y"]);
      // A null among the entries would make these throw.
      expect(() => store.recordResult(makeResult("a"))).not.toThrow();
      expect(() => store.clearEntries(["uxp"])).not.toThrow();
      expect(store.getState().entries).toHaveLength(1);
    },
  );

  it("an entry restored without a result says its run ended with InDesign", REGRESSION, () => {
    const done = { ...makeEntry("done"), result: makeResult("done") };
    const crashed = { ...makeEntry("crashed"), engine: "uxp" as const };
    const io = memoryIO({
      console: JSON.stringify({ entries: [done, crashed], inputHistory: [] }),
    });
    const [first, second] = createStateStore(io).getState().entries;
    expect(first).toEqual(done);
    expect(second!.result).toEqual({
      requestId: "crashed",
      engine: "uxp",
      ok: false,
      error: { dataType: "ERROR", response: { name: "Error", message: INTERRUPTED_MESSAGE } },
      logs: [],
      durationMs: 0,
    });
  });

  it("a command recorded in this session stays without a result until it lands (negative)", () => {
    const store = createStateStore(memoryIO());
    store.recordEntry(makeEntry("live"));
    expect(store.getState().entries[0]!.result).toBeUndefined();
    store.recordResult(makeResult("live"));
    expect(store.getState().entries[0]!.result).toEqual(makeResult("live"));
  });
});

describe("createStateStore — hidden toasts", () => {
  it("starts with none hidden, also from a file written before toasts", () => {
    expect(createStateStore(memoryIO()).getSettings().hiddenToasts).toEqual([]);
    const old = JSON.stringify({ entries: [], inputHistory: [], settings: { fontSize: 12 } });
    expect(createStateStore(memoryIO(old)).getSettings().hiddenToasts).toEqual([]);
  });

  it("keeps a hidden id across a restart", () => {
    const io = memoryIO();
    const store = createStateStore(io);
    store.updateSettings({ ...store.getSettings(), hiddenToasts: ["uxp-returned-promise"] });
    expect(createStateStore(io).getSettings().hiddenToasts).toEqual(["uxp-returned-promise"]);
  });

  it("drops garbage and unknown ids on load", () => {
    const file = (hiddenToasts: unknown) =>
      memoryIO(JSON.stringify({ entries: [], inputHistory: [], settings: { hiddenToasts } }));
    expect(createStateStore(file("uxp-returned-promise")).getSettings().hiddenToasts).toEqual([]);
    expect(
      createStateStore(file(["gone", 7, "uxp-returned-promise"])).getSettings().hiddenToasts,
    ).toEqual(["uxp-returned-promise"]);
  });
});

describe("createStateStore — console font and ligatures", () => {
  const file = (settings: unknown) =>
    memoryIO(JSON.stringify({ entries: [], inputHistory: [], settings }));

  it("defaults to Source Code Pro without ligatures, also from a file written before them", () => {
    for (const store of [createStateStore(memoryIO()), createStateStore(file({ fontSize: 12 }))]) {
      expect(store.getSettings()).toMatchObject({
        consoleFont: "source-code-pro",
        ligatures: false,
      });
    }
  });

  it("keeps a chosen font and ligatures across a restart", () => {
    const io = memoryIO();
    const store = createStateStore(io);
    store.updateSettings({ ...store.getSettings(), consoleFont: "fira-code", ligatures: true });
    expect(createStateStore(io).getSettings()).toMatchObject({
      consoleFont: "fira-code",
      ligatures: true,
    });
  });

  it("replaces an unknown font or a non-boolean ligatures on load (negative)", () => {
    const store = createStateStore(
      file({ consoleFont: "comic-mono", ligatures: "yes", fontSize: 12 }),
    );
    expect(store.getSettings()).toMatchObject({
      consoleFont: "source-code-pro",
      ligatures: false,
      fontSize: 12,
    });
    expect(createStateStore(file({ consoleFont: 3 })).getSettings().consoleFont).toBe(
      "source-code-pro",
    );
  });
});

describe("createStateStore — two files, and the move from plugin-data", () => {
  const legacyState = {
    entries: [makeEntry("a"), makeEntry("b")],
    inputHistory: ["code-a"],
    settings: { ...defaultSettings, engine: "uxp", fontSize: 19 },
  };

  it("a settings change writes only settings.json, never the history", () => {
    const io = memoryIO();
    const store = createStateStore(io);
    store.recordEntry(makeEntry("a"));
    io.written.length = 0;
    store.updateSettings({ ...defaultSettings, fontSize: 20 });
    expect(io.written).toEqual(["settings"]);
  });

  it("a lowered cap that trims also rewrites the log", () => {
    const io = memoryIO();
    const store = loaded(io);
    for (const id of ["a", "b", "c"]) store.recordEntry(makeEntry(id));
    io.written.length = 0;
    store.updateSettings({ ...defaultSettings, maxEntries: 1 });
    expect(io.written).toEqual(["settings", ...["logCopy", "log", "logCopy"]]);
    expect(records(io.files.log).filter((r) => "e" in r)).toHaveLength(1);
  });

  it("a raised cap that trims nothing leaves the log alone (negative)", () => {
    const io = memoryIO();
    const store = loaded(io);
    store.recordEntry(makeEntry("a"));
    io.written.length = 0;
    store.updateSettings({ ...defaultSettings, maxEntries: 20_000 });
    expect(io.written).toEqual(["settings"]);
  });

  it("entries and history go to console.jsonl, settings to settings.json", () => {
    const io = memoryIO();
    const store = createStateStore(io);
    store.recordEntry(makeEntry("a"), true);
    store.updateSettings({ ...defaultSettings, fontSize: 16 });
    expect(records(io.files.log)).toEqual([
      { compacted: 0 },
      { e: makeEntry("a") },
      { h: "code-a" },
    ]);
    expect(JSON.parse(io.files.settings!).fontSize).toBe(16);
  });

  it("moves the old one-file state in when neither file exists, and writes both at once", () => {
    const io = memoryIO({ ...INIT_DONE, legacy: JSON.stringify(legacyState) });
    const state = createStateStore(io).getState();
    expect(state.entries.map((e) => e.requestId)).toEqual(["a", "b"]);
    expect(state.inputHistory).toEqual(["code-a"]);
    expect(state.settings.fontSize).toBe(19);
    expect(io.written).toEqual(["settings", ...["logCopy", "log", "logCopy"]]);
    expect(records(io.files.log).filter((r) => "e" in r)).toHaveLength(2);
    expect(JSON.parse(io.files.settings!).engine).toBe("uxp");
    expect(io.files.legacy).toBe(JSON.stringify(legacyState));
  });

  it("the moved-in state is trimmed to its caps before it is written", () => {
    const io = memoryIO({
      legacy: JSON.stringify({
        ...legacyState,
        settings: { ...legacyState.settings, maxEntries: 1 },
      }),
    });
    createStateStore(io);
    const ids = records(io.files.log).flatMap((r) =>
      "e" in r ? [(r.e as ConsoleEntry).requestId] : [],
    );
    expect(ids).toEqual(["b"]);
  });

  it("never moves the old state in once both files exist", () => {
    const io = memoryIO({
      log: logOf([]),
      settings: "{}",
      legacy: JSON.stringify(legacyState),
    });
    const state = createStateStore(io).getState();
    expect(state.entries).toEqual([]);
    expect(state.settings.fontSize).toBe(defaultSettings.fontSize);
    expect(io.writeCount).toBe(0);
  });

  // A crash between the move's two writes leaves this state. The next load finishes the move.
  it("moves in only the settings when the history already exists", () => {
    const io = memoryIO({
      ...INIT_DONE,
      log: logOf([makeEntry("new")]),
      legacy: JSON.stringify(legacyState),
    });
    const state = createStateStore(io).getState();
    expect(state.entries.map((e) => e.requestId)).toEqual(["new"]);
    expect(state.settings.fontSize).toBe(19);
    expect(io.written).toEqual(["settings"]);
  });

  it("moves in only the history when settings.json already exists", () => {
    const io = memoryIO({
      settings: JSON.stringify({ fontSize: 22 }),
      legacy: JSON.stringify(legacyState),
    });
    const state = createStateStore(io).getState();
    expect(state.entries.map((e) => e.requestId)).toEqual(["a", "b"]);
    expect(state.settings.fontSize).toBe(22);
    expect(io.written).toEqual(["logCopy", "log", "logCopy"]);
  });

  it.for(["{not json", "[1,2]", "null", '"text"'])(
    "a garbage old file %j moves nothing in: only an empty log is started",
    (legacy) => {
      const io = memoryIO({ ...INIT_DONE, legacy });
      expect(createStateStore(io).getState()).toEqual({
        entries: [],
        inputHistory: [],
        settings: defaultSettings,
      });
      expect(io.written).toEqual(["logCopy", "log", "logCopy"]);
      expect(records(io.files.log)).toEqual([{ compacted: 0 }]);
    },
  );

  it("a corrupt console.json costs the history, never the settings", () => {
    const io = memoryIO({ console: "{broken", settings: JSON.stringify({ fontSize: 21 }) });
    const state = createStateStore(io).getState();
    expect(state.entries).toEqual([]);
    expect(state.settings.fontSize).toBe(21);
  });

  it("a corrupt settings.json costs the settings, never the history", () => {
    const io = memoryIO({
      console: JSON.stringify({ entries: [makeEntry("a")], inputHistory: ["x"] }),
      settings: "{broken",
    });
    const state = createStateStore(io).getState();
    expect(state.entries).toHaveLength(1);
    expect(state.inputHistory).toEqual(["x"]);
    expect(state.settings).toEqual(defaultSettings);
  });

  it("garbage lists and a garbage initScripts fall back on their own", () => {
    const io = memoryIO({
      console: JSON.stringify({ entries: "no", inputHistory: 5 }),
      settings: JSON.stringify({ fontSize: 15, initScripts: "nope" }),
    });
    const state = createStateStore(io).getState();
    expect(state.entries).toEqual([]);
    expect(state.inputHistory).toEqual([]);
    expect(state.settings.fontSize).toBe(15);
    expect(state.settings.initScripts).toEqual(defaultSettings.initScripts);
  });
});

describe("createStateStore — the log on disk, and the move from console.json", () => {
  const REGRESSION = { tags: ["regression"] };
  const done = (id: string) => ({ ...makeEntry(id), result: makeResult(id) });
  const oldFile = JSON.stringify({
    entries: [done("a"), done("b"), makeEntry("crashed")],
    inputHistory: ["code-a", "code-b"],
  });
  const ids = (io: ReturnType<typeof memoryIO>) =>
    createStateStore(memoryIO(io.files))
      .getState()
      .entries.map((e) => e.requestId);

  it("moves console.json into the log once, results and history included, then deletes it", () => {
    const io = memoryIO({ console: oldFile, settings: "{}" });
    const state = createStateStore(io).getState();
    expect(state.entries.map((e) => e.requestId)).toEqual(["a", "b", "crashed"]);
    expect(state.entries[0]!.result).toEqual(makeResult("a"));
    expect(state.inputHistory).toEqual(["code-a", "code-b"]);
    expect(io.written).toEqual([...["logCopy", "log", "logCopy"], "-console"]);
    expect(io.files.console).toBeUndefined();
    const again = memoryIO(io.files);
    const restored = createStateStore(again).getState();
    expect(again.writeCount).toBe(0);
    expect(restored.entries).toEqual(state.entries);
    expect(restored.inputHistory).toEqual(["code-a", "code-b"]);
  });

  it("keeps console.json when the log does not read back whole (negative)", () => {
    const io = memoryIO({ console: oldFile });
    io.write = (file, data) => {
      if (file !== "log") io.files[file] = data; // the log's write is lost
    };
    createStateStore(io);
    expect(io.files.console).toBe(oldFile);
    expect(io.written).not.toContain("-console");
    expect(ids(io)).toEqual(["a", "b", "crashed"]);
  });

  it("keeps console.json when the log reads back short (negative)", () => {
    const io = memoryIO({ console: oldFile });
    const write = io.write;
    io.write = (file, data) => write(file, file === "log" ? logOf([makeEntry("a")]) : data);
    createStateStore(io);
    expect(io.files.console).toBe(oldFile);
  });

  it.for(["{broken", "[1,2]", "null"])(
    "a console.json that does not parse %j is never deleted (negative)",
    (raw) => {
      const io = memoryIO({ console: raw });
      expect(createStateStore(io).getState().entries).toEqual([]);
      expect(io.files.console).toBe(raw);
      expect(io.written).not.toContain("-console");
    },
  );

  it("a crash while the copy was written: console.json is moved again", REGRESSION, () => {
    const io = memoryIO({ console: oldFile, logCopy: logOf([done("a")]).slice(0, 30) });
    expect(ids(io)).toEqual(["a", "b", "crashed"]);
    expect(createStateStore(io).getState().inputHistory).toEqual(["code-a", "code-b"]);
  });

  it("a crash after the copy, before the log: the copy is used", REGRESSION, () => {
    const copy = logOf([done("a"), done("b"), makeEntry("crashed")], ["code-a", "code-b"]);
    const io = memoryIO({ console: oldFile, logCopy: copy });
    const state = createStateStore(io).getState();
    expect(state.entries.map((e) => e.requestId)).toEqual(["a", "b", "crashed"]);
    expect(records(io.files.log).filter((r) => "e" in r)).toHaveLength(3);
    expect(records(io.files.log).at(-1)).toEqual({ compacted: 5 });
    expect(io.files.console).toBeUndefined(); // the log read back whole
  });

  it("a crash part-way through the log: the copy is used, not the torn log", REGRESSION, () => {
    const copy = logOf([done("a"), done("b")], ["code-a"]);
    const io = memoryIO({ log: copy.slice(0, copy.length - 20), logCopy: copy });
    const state = createStateStore(io).getState();
    expect(state.entries.map((e) => e.requestId)).toEqual(["a", "b"]);
    expect(state.inputHistory).toEqual(["code-a"]);
    expect(io.files.log).toBe(copy);
  });

  it(
    "a crash before the copy was emptied: the whole log wins, appends included",
    REGRESSION,
    () => {
      const copy = logOf([done("a")]);
      const log = copy + JSON.stringify({ e: makeEntry("later") }) + "\n";
      const io = memoryIO({ ...INIT_DONE, log, logCopy: copy, console: oldFile });
      const state = createStateStore(io).getState();
      expect(state.entries.map((e) => e.requestId)).toEqual(["a", "later"]);
      expect(io.writeCount).toBe(0);
      // console.json is left over from a finished move, so it is not read again.
      expect(io.files.console).toBe(oldFile);
    },
  );

  it(
    "a crash part-way through a later compaction's copy: the log is used whole",
    REGRESSION,
    () => {
      const log = logOf([done("a")]) + JSON.stringify({ e: makeEntry("b") }) + "\n";
      const io = memoryIO({ log, logCopy: '{"e":{"requestId":"a"' });
      expect(
        createStateStore(io)
          .getState()
          .entries.map((e) => e.requestId),
      ).toEqual(["a", "b"]);
    },
  );

  it(
    "a torn last line loses only that entry, and the next append starts a line of its own",
    REGRESSION,
    () => {
      const log =
        logOf([done("a")]) + JSON.stringify({ e: makeEntry("b") }) + '\n{"e":{"requestId":"tor';
      const io = memoryIO({ log });
      const store = createStateStore(io);
      expect(store.getState().entries.map((e) => e.requestId)).toEqual(["a", "b"]);
      store.recordEntry(makeEntry("c"), true);
      const restored = createStateStore(memoryIO(io.files)).getState();
      expect(restored.entries.map((e) => e.requestId)).toEqual(["a", "b", "c"]);
      expect(restored.inputHistory).toEqual(["code-c"]);
    },
  );

  it("a corrupt line in the middle loses only that line", REGRESSION, () => {
    const log =
      logOf([done("a")]) +
      [
        "{garbage",
        JSON.stringify({ e: makeEntry("b") }),
        "7",
        '{"x":1}',
        JSON.stringify({ h: "hb" }),
      ].join("\n") +
      "\n";
    const state = createStateStore(memoryIO({ log })).getState();
    expect(state.entries.map((e) => e.requestId)).toEqual(["a", "b"]);
    expect(state.inputHistory).toEqual(["hb"]);
  });

  it("an entry with no result line is recovered as interrupted", REGRESSION, () => {
    const log = logOf([]) + JSON.stringify({ e: { ...makeEntry("x"), engine: "uxp" } }) + "\n";
    const [entry] = createStateStore(memoryIO({ log })).getState().entries;
    expect(entry!.result).toMatchObject({
      requestId: "x",
      engine: "uxp",
      ok: false,
      error: { response: { message: INTERRUPTED_MESSAGE } },
    });
  });

  it("a result line for no entry, or with no requestId, is ignored (negative)", () => {
    const log =
      logOf([makeEntry("a")]) +
      [{ r: makeResult("ghost") }, { r: { ok: true } }, { r: 5 }]
        .map((r) => JSON.stringify(r))
        .join("\n") +
      "\n";
    const state = createStateStore(memoryIO({ log })).getState();
    expect(state.entries.map((e) => e.requestId)).toEqual(["a"]);
    expect(state.entries[0]!.result?.error?.response).toMatchObject({
      message: INTERRUPTED_MESSAGE,
    });
  });

  it("a log with no end mark and no copy keeps what lines it has, and is rewritten whole", () => {
    const log = JSON.stringify({ e: makeEntry("a") }) + "\n" + JSON.stringify({ h: "x" }) + "\n";
    const io = memoryIO({ ...INIT_DONE, log });
    const state = createStateStore(io).getState();
    expect(state.entries.map((e) => e.requestId)).toEqual(["a"]);
    expect(state.inputHistory).toEqual(["x"]);
    expect(io.written).toEqual(["logCopy", "log", "logCopy"]);
    expect(records(io.files.log).at(-1)).toEqual({ compacted: 2 });
  });

  it("a log loaded with more trimmed-away lines than live ones is compacted on load", () => {
    const lines = Array.from({ length: 1_200 }, (_, i) =>
      JSON.stringify({ e: makeEntry(`e${i}`) }),
    );
    const io = memoryIO({
      log: logOf([]) + lines.join("\n") + "\n",
      settings: JSON.stringify({ maxEntries: 3 }),
    });
    createStateStore(io);
    expect(io.written).toEqual(["logCopy", "log", "logCopy"]);
    expect(records(io.files.log)).toHaveLength(4);
  });

  it("a whole log under the threshold is loaded without a write (negative)", () => {
    const io = memoryIO({ ...INIT_DONE, log: logOf([done("a")], ["h"]) });
    createStateStore(io);
    expect(io.writeCount).toBe(0);
  });
});

describe("createStateStore — the init scripts are files", () => {
  const settingsWith = (initScripts: unknown, over: object = {}) =>
    JSON.stringify({ ...defaultSettings, fontSize: 17, ...over, initScripts });
  const settingsOf = (io: ReturnType<typeof memoryIO>) =>
    JSON.parse(io.files.settings!) as Record<string, unknown>;

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a first start with no init files and no settings.json writes the samples as them", () => {
    const io = memoryIO();
    const store = createStateStore(io);
    expect(io.files.initExtendscript).toBe(SAMPLE_JSX);
    expect(io.files.initUxp).toBe(SAMPLE_IDJS);
    expect(store.getInitScript("extendscript")).toBe(SAMPLE_JSX);
    expect(store.getInitScript("uxp")).toBe(SAMPLE_IDJS);
    expect("initScripts" in settingsOf(io)).toBe(false);
  });

  it("the samples are the shipped files: an ES3 sample and the UXP one", () => {
    expect(SAMPLE_JSX).toContain("var doc = null;");
    expect(SAMPLE_IDJS).toContain('require("indesign")');
  });

  it("moves the scripts in settings.json to the files once, and drops them from settings.json", () => {
    const io = memoryIO({
      settings: settingsWith({ extendscript: "var e = 1;", uxp: "const u = 2;" }),
    });
    const store = createStateStore(io);
    expect(io.files.initExtendscript).toBe("var e = 1;");
    expect(io.files.initUxp).toBe("const u = 2;");
    expect(store.getInitScript("extendscript")).toBe("var e = 1;");
    const saved = settingsOf(io);
    expect("initScripts" in saved).toBe(false);
    expect(saved.fontSize).toBe(17); // the other settings stay
    const again = memoryIO({ ...io.files });
    createStateStore(again);
    expect(again.writeCount).toBe(0);
  });

  it("a move whose write fails keeps the script in settings.json, in force, and is tried again next start (negative)", () => {
    const io = memoryIO({
      settings: settingsWith({ extendscript: "var keep = 1;", uxp: "const u = 2;" }),
    });
    io.failing.add("initExtendscript");
    const store = createStateStore(io);
    expect(io.files.initExtendscript).toBeUndefined();
    expect(settingsOf(io).initScripts).toEqual({ extendscript: "var keep = 1;" });
    expect(io.files.initUxp).toBe("const u = 2;"); // the other engine moved
    expect(store.getInitScript("extendscript")).toBe("var keep = 1;");
    const next = memoryIO({ ...io.files });
    createStateStore(next);
    expect(next.files.initExtendscript).toBe("var keep = 1;");
    expect("initScripts" in settingsOf(next)).toBe(false);
  });

  it("a write that lands but reads back different is a failed move: settings.json keeps it (negative)", () => {
    const io = memoryIO({ settings: settingsWith({ extendscript: "var whole = 1;", uxp: "" }) });
    const write = io.write.bind(io);
    io.write = (file, data) => write(file, file === "initExtendscript" ? data.slice(0, 4) : data);
    createStateStore(io);
    expect(settingsOf(io).initScripts).toEqual({ extendscript: "var whole = 1;" });
  });

  it("a file and a settings.json script both there and equal: the file stays, settings.json lets go", () => {
    const io = memoryIO({
      initExtendscript: "var same = 1;",
      initUxp: "",
      settings: settingsWith({ extendscript: "var same = 1;", uxp: "" }),
    });
    createStateStore(io);
    expect(io.written).not.toContain("initExtendscript");
    expect(io.files.initExtendscriptKept).toBeUndefined();
    expect("initScripts" in settingsOf(io)).toBe(false);
  });

  it("a file and a different settings.json script: the file is in force, the other kept beside it", () => {
    const io = memoryIO({
      initExtendscript: "var file = 1;",
      initUxp: "",
      settings: settingsWith({ extendscript: "var fromSettings = 1;", uxp: "" }),
    });
    const store = createStateStore(io);
    expect(store.getInitScript("extendscript")).toBe("var file = 1;");
    expect(io.files.initExtendscript).toBe("var file = 1;");
    expect(io.files.initExtendscriptKept).toBe("var fromSettings = 1;");
    expect("initScripts" in settingsOf(io)).toBe(false);
  });

  it("a different settings.json script whose keeping file cannot be written stays in settings.json (negative)", () => {
    const io = memoryIO({
      initExtendscript: "var file = 1;",
      initUxp: "",
      settings: settingsWith({ extendscript: "var fromSettings = 1;", uxp: "" }),
    });
    io.failing.add("initExtendscriptKept");
    createStateStore(io);
    expect(settingsOf(io).initScripts).toEqual({ extendscript: "var fromSettings = 1;" });
    expect(io.files.initExtendscript).toBe("var file = 1;");
  });

  it("a keeping file already there with other text is not overwritten: settings.json keeps its copy (negative)", () => {
    const io = memoryIO({
      initExtendscript: "var file = 1;",
      initExtendscriptKept: "var earlier = 1;",
      initUxp: "",
      settings: settingsWith({ extendscript: "var fromSettings = 1;", uxp: "" }),
    });
    createStateStore(io);
    expect(io.files.initExtendscriptKept).toBe("var earlier = 1;");
    expect(settingsOf(io).initScripts).toEqual({ extendscript: "var fromSettings = 1;" });
  });

  it("an unreadable init file is no init script, and is never written over (negative)", () => {
    const io = memoryIO({ settings: settingsWith({ extendscript: "var s = 1;", uxp: "" }) });
    io.unreadable.add("initExtendscript");
    io.unreadable.add("initUxp");
    const store = createStateStore(io);
    expect(store.getInitScript("extendscript")).toBe("");
    expect(store.getInitScript("uxp")).toBe("");
    expect(io.written).not.toContain("initExtendscript");
    expect(io.written).not.toContain("initUxp");
    // The script cannot be compared with the file, so settings.json keeps its copy.
    expect(settingsOf(io).initScripts).toEqual({ extendscript: "var s = 1;" });
  });

  it("an unreadable init file on a first start gets no sample written over it (negative)", () => {
    const io = memoryIO();
    io.unreadable.add("initExtendscript");
    const store = createStateStore(io);
    expect(io.written).not.toContain("initExtendscript");
    expect(store.getInitScript("extendscript")).toBe("");
    expect(io.files.initUxp).toBe(SAMPLE_IDJS);
  });

  it("an existing init file is never replaced by a sample, on a first start too (negative)", () => {
    const io = memoryIO({ initExtendscript: "var mine = 1;", initUxp: "const mine = 2;" });
    const store = createStateStore(io);
    expect(io.written.filter((f) => f.startsWith("init") || f === "settings")).toEqual([]);
    expect(store.getInitScript("extendscript")).toBe("var mine = 1;");
    expect(store.getInitScript("uxp")).toBe("const mine = 2;");
  });

  it("an empty init file is an empty script: no sample is written over it", () => {
    const io = memoryIO({ ...INIT_DONE, settings: settingsWith({ extendscript: "", uxp: "" }) });
    const store = createStateStore(io);
    expect(io.files.initExtendscript).toBe("");
    expect(store.getInitScript("extendscript")).toBe("");
    expect("initScripts" in settingsOf(io)).toBe(false);
  });

  it("settings.json with empty scripts and no files gets the samples, then lets go of them", () => {
    const io = memoryIO({ settings: settingsWith({ extendscript: "", uxp: "" }) });
    createStateStore(io);
    expect(io.files.initExtendscript).toBe(SAMPLE_JSX);
    expect(io.files.initUxp).toBe(SAMPLE_IDJS);
    expect("initScripts" in settingsOf(io)).toBe(false);
  });

  it("a sample that cannot be written leaves settings.json holding its place, for the next start (negative)", () => {
    const io = memoryIO({ settings: settingsWith({ extendscript: "", uxp: "" }) });
    io.failing.add("initUxp");
    const store = createStateStore(io);
    expect(store.getInitScript("uxp")).toBe("");
    expect(settingsOf(io).initScripts).toEqual({ uxp: "" });
    const next = memoryIO({ ...io.files });
    createStateStore(next);
    expect(next.files.initUxp).toBe(SAMPLE_IDJS);
    expect("initScripts" in settingsOf(next)).toBe(false);
  });

  it("a missing file once the move is done is no init script: no sample comes back", () => {
    const io = memoryIO({ initUxp: "", settings: JSON.stringify({ fontSize: 15 }) });
    const store = createStateStore(io);
    expect(store.getInitScript("extendscript")).toBe("");
    expect(io.written.filter((f) => f.startsWith("init") || f === "settings")).toEqual([]);
  });

  it("an init file edited in another editor is what the next run gets", () => {
    const io = memoryIO({ ...INIT_DONE, settings: "{}" });
    const store = createStateStore(io);
    io.files.initExtendscript = "var edited = 1;";
    expect(store.getInitScript("extendscript")).toBe("var edited = 1;");
    io.files.initUxp = "const edited = 2;";
    expect(store.readInitScripts()).toEqual({
      extendscript: "var edited = 1;",
      uxp: "const edited = 2;",
    });
  });

  it("an init file deleted or made unreadable after the load is no init script, never a throw (negative)", () => {
    const io = memoryIO({
      initExtendscript: "var a = 1;",
      initUxp: "const b = 2;",
      settings: "{}",
    });
    const store = createStateStore(io);
    delete io.files.initExtendscript;
    io.unreadable.add("initUxp");
    expect(store.getInitScript("extendscript")).toBe("");
    expect(store.getInitScript("uxp")).toBe("");
  });

  it("setInitScript writes the file and leaves settings.json alone", () => {
    const io = memoryIO({ ...INIT_DONE, settings: "{}" });
    const store = loaded(io);
    store.setInitScript("uxp", "const saved = 1;");
    expect(io.files.initUxp).toBe("const saved = 1;");
    expect(io.written).toEqual(["initUxp"]);
    expect(store.getSettings().initScripts.uxp).toBe("const saved = 1;");
  });

  it("setInitScript whose write fails keeps the script in settings.json and in force (negative)", () => {
    const io = memoryIO({ initExtendscript: "var old = 1;", initUxp: "", settings: "{}" });
    const store = loaded(io);
    io.failing.add("initExtendscript");
    store.setInitScript("extendscript", "var unsaved = 1;");
    expect(io.files.initExtendscript).toBe("var old = 1;");
    expect(settingsOf(io).initScripts).toEqual({ extendscript: "var unsaved = 1;" });
    expect(store.getInitScript("extendscript")).toBe("var unsaved = 1;");
    io.failing.clear();
    store.setInitScript("extendscript", "var saved = 1;");
    expect(io.files.initExtendscript).toBe("var saved = 1;");
    expect("initScripts" in settingsOf(io)).toBe(false);
    expect(store.getInitScript("extendscript")).toBe("var saved = 1;");
  });

  it("updateSettings never writes an init file: a payload's copy may be older than the file (negative)", () => {
    const io = memoryIO({ initExtendscript: "var file = 1;", initUxp: "", settings: "{}" });
    const store = loaded(io);
    store.updateSettings({
      ...store.getSettings(),
      fontSize: 20,
      initScripts: { extendscript: "var stale = 1;", uxp: "stale" },
    });
    expect(io.files.initExtendscript).toBe("var file = 1;");
    expect(io.written).toEqual(["settings"]);
    const saved = settingsOf(io);
    expect(saved.fontSize).toBe(20);
    expect("initScripts" in saved).toBe(false);
  });
});

/**
 * Behaves like UXP's fs: `mkdir` is async, a missing path throws on read and stat, and so
 * does a write into a missing folder. `mkdir` settles when the test calls `release`.
 */
function fakeFs(opts: { folders?: string[]; mkdir?: "ok" | "fails" | "race" } = {}) {
  const folders = new Set(opts.folders ?? []);
  const files = new Map<string, string>();
  const log: string[] = [];
  const nameOf = (path: string) => path.slice(path.lastIndexOf("\\") + 1);
  let releaseMkdir: () => void = () => {};
  const fsys: FileSystem = {
    readFileSync(path) {
      const text = files.get(path);
      if (text === undefined) throw new Error("no such file or directory");
      return text;
    },
    writeFileSync(path, data, options) {
      const inScheme = path.startsWith("plugin-data:");
      if (!inScheme && !folders.has(path.slice(0, path.lastIndexOf("\\")))) {
        throw new Error("no such file or directory");
      }
      const append = options.flag === "a";
      files.set(path, append ? (files.get(path) ?? "") + data : data);
      log.push(`${append ? "append" : "write"} ${nameOf(path)} ${data}`);
    },
    unlink(path) {
      log.push(`unlink ${nameOf(path)}`);
      if (!files.delete(path)) return Promise.reject(new Error("no such file or directory"));
      return Promise.resolve(undefined);
    },
    lstatSync(path) {
      if (files.has(path)) return { isDirectory: () => false };
      if (!folders.has(path)) throw -4058;
      return { isDirectory: () => true };
    },
    mkdir(path) {
      log.push("mkdir");
      return new Promise((resolve, reject) => {
        releaseMkdir = () => {
          if (opts.mkdir === "fails") return reject(new Error("access denied"));
          folders.add(path);
          // Another panel made the folder between our check and our mkdir.
          if (opts.mkdir === "race") return reject(new Error("file already exists"));
          resolve(undefined);
        };
      });
    },
  };
  return { fsys, files, log, release: () => releaseMkdir() };
}

const FOLDER = "C:\\Users\\u\\AppData\\Roaming\\Command-Console-III\\IDSN\\Version 21";
const flushAll = () => new Promise((r) => setTimeout(r, 0));

describe("createFileIO — the data folder on disk", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes synchronously into a folder that exists", () => {
    const f = fakeFs({ folders: [FOLDER] });
    createFileIO(f.fsys, FOLDER).write("console", "1");
    expect(f.files.get(`${FOLDER}\\console.json`)).toBe("1");
    expect(f.log).toEqual(["write console.json 1"]);
  });

  it("makes a missing folder first, then writes in order, the last write winning", async () => {
    const f = fakeFs();
    const io = createFileIO(f.fsys, FOLDER);
    io.write("console", "1");
    io.write("settings", "s");
    io.write("console", "2");
    expect(f.files.size).toBe(0); // queued behind mkdir
    f.release();
    await flushAll();
    expect(f.log).toEqual([
      "mkdir",
      "write console.json 1",
      "write settings.json s",
      "write console.json 2",
    ]);
    io.write("console", "3");
    expect(f.files.get(`${FOLDER}\\console.json`)).toBe("3");
    expect(f.log.filter((l) => l === "mkdir")).toHaveLength(1);
  });

  it("a write made while the queue drains still lands after the queued ones", async () => {
    const f = fakeFs();
    const io = createFileIO(f.fsys, FOLDER);
    io.write("console", "1");
    f.release();
    await Promise.resolve(); // mkdir settled, the queue not yet drained
    io.write("console", "2");
    await flushAll();
    expect(f.log.slice(1)).toEqual(["write console.json 1", "write console.json 2"]);
  });

  it("another panel making the folder first is not a failure", async () => {
    const f = fakeFs({ mkdir: "race" });
    createFileIO(f.fsys, FOLDER).write("console", "1");
    f.release();
    await flushAll();
    expect(f.files.get(`${FOLDER}\\console.json`)).toBe("1");
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("starts making a missing folder when it is created, before any write", () => {
    const f = fakeFs();
    createFileIO(f.fsys, FOLDER);
    expect(f.log).toEqual(["mkdir"]);
  });

  it("a folder made before the first command means that command's entry is written at once", async () => {
    const f = fakeFs();
    const io = createFileIO(f.fsys, FOLDER);
    f.release(); // the folder is made while the panel loads
    await flushAll();
    io.write("console", "entry");
    expect(f.files.get(`${FOLDER}\\console.json`)).toBe("entry");
  });

  it("a folder that cannot be made warns and never throws; a write tries again", async () => {
    const f = fakeFs({ mkdir: "fails" });
    const io = createFileIO(f.fsys, FOLDER);
    f.release();
    await flushAll();
    expect(console.warn).toHaveBeenCalled();
    expect(() => io.write("console", "1")).not.toThrow();
    f.release();
    await flushAll();
    expect(f.files.size).toBe(0);
    expect(f.log.filter((l) => l === "mkdir")).toHaveLength(2);
  });

  it("the store's move from plugin-data lands in a new folder, both files, after mkdir", async () => {
    const f = fakeFs();
    f.files.set(
      "plugin-data:/console-state.json",
      JSON.stringify({
        entries: [makeEntry("old")],
        inputHistory: ["h"],
        settings: { ...defaultSettings, fontSize: 18 },
      }),
    );
    const store = createStateStore(createFileIO(f.fsys, FOLDER));
    store.recordEntry(makeEntry("next")); // queued behind the move's writes
    f.release();
    await flushAll();
    expect(f.log[0]).toBe("mkdir");
    expect(f.log.slice(1).map((l) => l.split(" ").slice(0, 2).join(" "))).toEqual([
      // These wait for mkdir too and cannot be read back yet, so settings.json keeps the empty
      // scripts and the next start checks them again.
      "write init.jsx",
      "write init.idjs",
      "write settings.json",
      "write console.jsonl.tmp",
      "write console.jsonl",
      "write console.jsonl.tmp",
      "append console.jsonl",
    ]);
    const saved = createStateStore(createFileIO(f.fsys, FOLDER)).getState();
    expect(saved.entries.map((e) => e.requestId)).toEqual(["old", "next"]);
    expect(saved.inputHistory).toEqual(["h"]);
    expect(JSON.parse(f.files.get(`${FOLDER}\\settings.json`)!).fontSize).toBe(18);
    expect(f.files.get(`${FOLDER}\\init.jsx`)).toBe(SAMPLE_JSX);
    expect("initScripts" in JSON.parse(f.files.get(`${FOLDER}\\settings.json`)!)).toBe(false);
  });

  it("tells a file that is there from one that is not", () => {
    const f = fakeFs({ folders: [FOLDER] });
    f.files.set(`${FOLDER}\\init.jsx`, "");
    const io = createFileIO(f.fsys, FOLDER);
    expect(io.exists("initExtendscript")).toBe(true);
    expect(io.exists("initUxp")).toBe(false);
  });

  it("reads a missing file as null, and the old plugin-data file by its URL", () => {
    const f = fakeFs({ folders: [FOLDER] });
    f.files.set("plugin-data:/console-state.json", "old");
    const io = createFileIO(f.fsys, FOLDER);
    expect(io.read("console")).toBeNull();
    expect(io.readLegacy()).toBe("old");
  });

  it("the plugin-data fallback needs no folder and writes beside the old file", () => {
    const f = fakeFs();
    createFileIO(f.fsys, FALLBACK_FOLDER).write("settings", "s");
    expect(f.files.get("plugin-data:/settings.json")).toBe("s");
    expect(f.log).not.toContain("mkdir");
  });

  it("an append adds to the file, in order behind a folder still being made", async () => {
    const f = fakeFs();
    const io = createFileIO(f.fsys, FOLDER);
    io.write("log", "a\n");
    io.append("log", "b\n");
    expect(f.files.size).toBe(0);
    f.release();
    await flushAll();
    io.append("log", "c\n"); // drained: synchronous
    expect(f.files.get(`${FOLDER}\\console.jsonl`)).toBe("a\nb\nc\n");
    expect(f.log.slice(1)).toEqual([
      "write console.jsonl a\n",
      "append console.jsonl b\n",
      "append console.jsonl c\n",
    ]);
  });

  it("remove deletes the file in the background; a missing one warns and never throws", async () => {
    const f = fakeFs({ folders: [FOLDER] });
    f.files.set(`${FOLDER}\\console.json`, "old");
    const io = createFileIO(f.fsys, FOLDER);
    io.remove("console");
    await flushAll();
    expect(f.files.has(`${FOLDER}\\console.json`)).toBe(false);
    expect(console.warn).not.toHaveBeenCalled();
    expect(() => io.remove("console")).not.toThrow();
    await flushAll();
    expect(console.warn).toHaveBeenCalled();
  });

  it("the store moves a console.json on disk into console.jsonl and deletes it", async () => {
    const f = fakeFs({ folders: [FOLDER] });
    f.files.set(
      `${FOLDER}\\console.json`,
      JSON.stringify({ entries: [makeEntry("old")], inputHistory: ["h"] }),
    );
    createStateStore(createFileIO(f.fsys, FOLDER));
    await flushAll();
    expect(f.files.has(`${FOLDER}\\console.json`)).toBe(false);
    expect(f.files.get(`${FOLDER}\\console.jsonl.tmp`)).toBe("");
    const restored = createStateStore(createFileIO(f.fsys, FOLDER)).getState();
    expect(restored.entries.map((e) => e.requestId)).toEqual(["old"]);
    expect(restored.inputHistory).toEqual(["h"]);
  });

  it("a failed write warns and never throws", () => {
    const f = fakeFs({ folders: [FOLDER] });
    f.fsys.writeFileSync = () => {
      throw new Error("disk full");
    };
    expect(() => createFileIO(f.fsys, FOLDER).write("console", "1")).not.toThrow();
    expect(console.warn).toHaveBeenCalled();
  });
});
