import { describe, expect, it, vi } from "vite-plus/test";
import {
  failedResult,
  agentsAllowed,
  agentCallId,
  isAgentInspectArgs,
  isAgentRenderArgs,
  isAgentHighlightArgs,
  toAgentAnswer,
  isAgentOrigin,
  isAgentOutlineArgs,
  toAgentHelpers,
  toConsoleEntry,
  executeRequestProblem,
  guarded,
  helperEndLineOf,
  isClearDisplay,
  isEnvelope,
  isMaxDepth,
  isToastId,
  MAX_DEPTH_RANGE,
  maxDepthOf,
  mergeSettings,
  requestIdOf,
  sanitizeEnvelope,
  settingsProblem,
  prefsFileRequestProblem,
  prefsCommitProblem,
  toConsoleState,
  toExecLog,
  toExecuteResult,
  toResultPath,
  MAX_PATH_STEPS,
  toToastIds,
  CONSOLE_FONTS,
  isConsoleFont,
  isDictionaryRequest,
  toDictionaryStatus,
  toDictionaryText,
  DEFAULT_INSPECTOR_SETTINGS,
  DEFAULT_SETTINGS,
  inspectorSettingsProblem,
  isPrefsCategory,
  toInspectorSettings,
} from "./guards";
import type { ConsoleSettings, Envelope } from "./messages";

const defaults: ConsoleSettings = {
  engine: "extendscript",
  fontSize: 14,
  initScripts: { uxp: "", extendscript: "" },
  undoPerCommand: false,
  transpileBypass: false,
  displayFilter: "extendscript",
  maxEntries: 10000,
  maxHistory: 10000,
  maxDepth: 4,
  hiddenToasts: [],
  consoleFont: "source-code-pro",
  ligatures: false,
};

describe("guarded", () => {
  it("passes arguments through and returns nothing", () => {
    const fn = vi.fn((_a: number, _b: number) => 5);
    const g = guarded("t", fn);
    expect(g(1, 2)).toBeUndefined();
    expect(fn).toHaveBeenCalledWith(1, 2);
  });

  it("swallows a synchronous throw with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = guarded("boom", () => {
      throw new Error("x");
    });
    expect(() => g()).not.toThrow();
    expect(warn).toHaveBeenCalledWith("[cc3] boom failed:", expect.any(Error));
    warn.mockRestore();
  });

  it("swallows a rejection with a warning (no unhandled rejection)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    guarded("later", async () => {
      throw new Error("y");
    })();
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalledWith("[cc3] later failed:", expect.any(Error));
    warn.mockRestore();
  });
});

describe("executeRequestProblem", () => {
  const good = { requestId: "a", engine: "uxp", code: "1", input: "1" };
  it("accepts a valid request, with or without resetSession", () => {
    expect(executeRequestProblem(good)).toBeNull();
    expect(executeRequestProblem({ ...good, resetSession: true })).toBeNull();
  });
  it.for([
    [null, "not an object"],
    [[], "not an object"],
    [{ ...good, requestId: "" }, "no requestId"],
    [{ ...good, requestId: 3 }, "no requestId"],
    [{ ...good, engine: "js" }, "unknown engine"],
    [{ ...good, code: null }, "code"],
    [{ ...good, input: 1 }, "input"],
    [{ ...good, resetSession: "yes" }, "resetSession"],
  ] as const)("rejects %j", ([v, why]) => {
    expect(executeRequestProblem(v)).toContain(why);
  });
  it("a bad helperEndLine never rejects the request: it only costs the line filter", () => {
    for (const helperEndLine of [0, -1, 2.5, "1", null, {}, 1e9]) {
      expect(executeRequestProblem({ ...good, helperEndLine })).toBeNull();
    }
  });
  it("requestIdOf finds the id even of a malformed request", () => {
    expect(requestIdOf({ requestId: "z", engine: "?" })).toBe("z");
    expect(requestIdOf({ requestId: "" })).toBeNull();
    expect(requestIdOf("z")).toBeNull();
  });
});

describe("settingsProblem", () => {
  it("accepts complete settings", () => {
    expect(settingsProblem(defaults)).toBeNull();
    expect(settingsProblem({ ...defaults, displayFilter: "all" })).toBeNull();
  });
  it.for([
    null,
    { ...defaults, engine: "js" },
    { ...defaults, fontSize: 0 },
    { ...defaults, fontSize: "14" },
    { ...defaults, initScripts: { uxp: "" } },
    { ...defaults, undoPerCommand: 1 },
    { ...defaults, transpileBypass: null },
    { ...defaults, displayFilter: "both" },
    { ...defaults, maxEntries: -1 },
    { ...defaults, maxHistory: 1.5 },
  ])("rejects %j", (v) => {
    expect(settingsProblem(v)).not.toBeNull();
  });
});

describe("maxDepth", () => {
  const BAD: unknown[] = [0, -1, 2.5, "4", NaN, Infinity, 21, 1000, null, true];

  it("defaults to 4, CC II's maxLevel, within 1..20", () => {
    expect(MAX_DEPTH_RANGE).toEqual({ min: 1, max: 20, default: 4 });
  });

  it.for([1, 4, 6, 20])("accepts %j", (d) => {
    expect(isMaxDepth(d)).toBe(true);
    expect(settingsProblem({ ...defaults, maxDepth: d })).toBeNull();
    expect(mergeSettings(defaults, { maxDepth: d }).maxDepth).toBe(d);
    expect(maxDepthOf({ maxDepth: d })).toBe(d);
  });

  it("is optional: settings persisted before it existed are still valid", () => {
    const { maxDepth: _, ...older } = defaults;
    expect(settingsProblem(older)).toBeNull();
    expect(maxDepthOf(older)).toBe(4);
  });

  it.for(BAD)("rejects %j in PERSIST_SETTINGS", (d) => {
    expect(isMaxDepth(d)).toBe(false);
    expect(settingsProblem({ ...defaults, maxDepth: d })).toMatch(/maxDepth/);
  });

  it.for(BAD)("restores %j as the default, keeping the other fields", (d) => {
    const merged = mergeSettings({ ...defaults, maxDepth: 4 }, { fontSize: 18, maxDepth: d });
    expect(merged.maxDepth).toBe(4);
    expect(merged.fontSize).toBe(18);
    expect(maxDepthOf({ maxDepth: d })).toBe(4);
  });

  it("maxDepthOf a non-object is the default", () => {
    expect(maxDepthOf(undefined)).toBe(4);
    expect(maxDepthOf("6")).toBe(4);
  });
});

describe("isClearDisplay", () => {
  it("accepts a list of engines, including an empty one", () => {
    expect(isClearDisplay({ engines: ["uxp", "extendscript"] })).toBe(true);
    expect(isClearDisplay({ engines: [] })).toBe(true);
  });
  it.for([null, {}, { engines: "uxp" }, { engines: ["uxp", 1] }])("rejects %j", (v) => {
    expect(isClearDisplay(v)).toBe(false);
  });
});

describe("envelopes", () => {
  const good: Envelope = {
    dataType: "OBJECT",
    response: {
      a: { dataType: "ARRAY", response: [{ dataType: "NUMBER", response: 1 }] },
      n: { dataType: "NUMBER", response: null as unknown as number }, // NaN over JSON
      f: { dataType: "FUNCTION", response: { name: "f" } },
      e: { dataType: "ERROR", response: { name: "Error", message: "m", line: 2 } },
      c: { dataType: "COLLECTION", response: "Pages (3)" },
    },
  };

  it("a valid envelope passes and is returned as is", () => {
    expect(isEnvelope(good)).toBe(true);
    expect(sanitizeEnvelope(good)).toBe(good);
  });

  it.for<unknown>([
    null,
    "STRING",
    { dataType: "STRING", response: { toString: 1 } },
    { dataType: "COLLECTION", response: 3 },
    { dataType: "BOOLEAN", response: "true" },
    { dataType: "FUNCTION", response: "f" },
    { dataType: "ERROR", response: { name: "E" } },
    { dataType: "WHAT", response: "" },
  ])("%j is malformed", (v) => {
    expect(isEnvelope(v)).toBe(false);
    expect(sanitizeEnvelope(v)).toEqual({ dataType: "UKN", response: "(malformed value)" });
  });

  it("repairs only the malformed node of a nested value", () => {
    const bad = {
      dataType: "ARRAY",
      response: [
        { dataType: "NUMBER", response: 1 },
        { dataType: "OBJECT", response: { x: { dataType: "STRING", response: {} } } },
      ],
    };
    expect(sanitizeEnvelope(bad)).toEqual({
      dataType: "ARRAY",
      response: [
        { dataType: "NUMBER", response: 1 },
        {
          dataType: "OBJECT",
          response: { x: { dataType: "UKN", response: "(malformed value)" } },
        },
      ],
    });
  });

  it("a too-deep value is malformed, not a stack overflow", () => {
    let v: unknown = { dataType: "NUMBER", response: 1 };
    for (let i = 0; i < 200; i++) v = { dataType: "ARRAY", response: [v] };
    expect(isEnvelope(v)).toBe(false);
    expect(() => sanitizeEnvelope(v)).not.toThrow();
  });
});

describe("toExecuteResult / toExecLog", () => {
  it("keeps a valid result", () => {
    const r = {
      requestId: "a",
      engine: "uxp",
      ok: true,
      result: { dataType: "NUMBER", response: 2 },
      logs: [{ level: "warn", parts: [{ dataType: "STRING", response: "w" }] }],
      durationMs: 3,
    };
    expect(toExecuteResult(r)).toEqual(r);
  });

  it("keeps a sandbox run's report, and drops one that is not an object (negative)", () => {
    const r = { requestId: "a", engine: "uxp", ok: true, logs: [], durationMs: 1 };
    const sandbox = { document: { name: "A", specifier: null }, cleanedUp: true };
    expect(toExecuteResult({ ...r, sandbox })?.sandbox).toEqual(sandbox);
    expect(toExecuteResult({ ...r, sandbox: "yes" })).not.toHaveProperty("sandbox");
  });

  it("keeps abandoned on a failed result only, and only as true (negative)", () => {
    const r = { requestId: "a", engine: "uxp", ok: false, logs: [], durationMs: 1 };
    expect(toExecuteResult({ ...r, abandoned: true })?.abandoned).toBe(true);
    expect(toExecuteResult({ ...r, abandoned: "yes" })).not.toHaveProperty("abandoned");
    expect(toExecuteResult({ ...r, ok: true, abandoned: true })).not.toHaveProperty("abandoned");
  });

  it("keeps documentChanged on a failed result only, and only as a boolean (negative)", () => {
    const r = { requestId: "a", engine: "uxp", ok: false, logs: [], durationMs: 1 };
    expect(toExecuteResult({ ...r, documentChanged: true })?.documentChanged).toBe(true);
    expect(toExecuteResult({ ...r, documentChanged: false })?.documentChanged).toBe(false);
    expect(toExecuteResult({ ...r, documentChanged: "yes" })).not.toHaveProperty("documentChanged");
    expect(toExecuteResult({ ...r, ok: true, documentChanged: true })).not.toHaveProperty(
      "documentChanged",
    );
  });

  it.for([null, "a", {}, { requestId: 1 }])("%j has no requestId: null", (v) => {
    expect(toExecuteResult(v)).toBeNull();
  });

  it("repairs bad fields instead of throwing", () => {
    expect(
      toExecuteResult({
        requestId: "a",
        engine: 7,
        ok: "yes",
        logs: [null, { level: "loud", parts: [{}] }],
        error: "boom",
      }),
    ).toEqual({
      requestId: "a",
      engine: "extendscript",
      ok: false,
      logs: [{ level: "log", parts: [{ dataType: "UKN", response: "(malformed value)" }] }],
      durationMs: 0,
      error: { dataType: "UKN", response: "(malformed value)" },
    });
    expect(toExecuteResult({ requestId: "a", logs: "x" })?.logs).toEqual([]);
  });

  it("an EXEC_LOG without requestId or log is null", () => {
    expect(toExecLog(null)).toBeNull();
    expect(toExecLog({ requestId: "a" })).toBeNull();
    expect(toExecLog({ requestId: "a", log: { parts: "x" } })).toBeNull();
    expect(toExecLog({ requestId: "a", log: { level: "info", parts: [] } })).toEqual({
      requestId: "a",
      log: { level: "info", parts: [] },
    });
  });
});

describe("toResultPath", () => {
  const steps = [
    { kind: "prop", name: "pages" },
    { kind: "index" },
    { kind: "call", name: "item" },
  ];

  it("keeps a valid path, with or without a root", () => {
    expect(toResultPath({ root: "app", steps })).toEqual({ root: "app", steps });
    expect(toResultPath({ steps })).toEqual({ steps });
  });

  it("drops extra fields on a step", () => {
    expect(toResultPath({ steps: [{ kind: "index", name: "x" }] })).toEqual({
      steps: [{ kind: "index" }],
    });
  });

  it.for([
    null,
    "app.side",
    {},
    { steps: [] },
    { steps: "x" },
    { root: 1, steps },
    { steps: [{ kind: "prop" }] },
    { steps: [{ kind: "call", name: 3 }] },
    { steps: [{ kind: "spread", name: "x" }] },
    { steps: [...steps, null] },
    { steps: Array.from({ length: MAX_PATH_STEPS + 1 }, () => ({ kind: "index" })) },
  ])("%j is no path", (v) => {
    expect(toResultPath(v)).toBeUndefined();
  });

  it("toExecuteResult carries a valid path and drops a bad one", () => {
    const base = { requestId: "a", ok: true, logs: [] };
    expect(toExecuteResult({ ...base, path: { root: "app", steps } })?.path).toEqual({
      root: "app",
      steps,
    });
    expect(toExecuteResult({ ...base, path: { steps: [{ kind: "prop" }] } })).not.toHaveProperty(
      "path",
    );
  });
});

describe("toConsoleState / mergeSettings", () => {
  it("drops bad entries and history items, keeps good ones", () => {
    const state = toConsoleState(
      {
        entries: [
          { requestId: "a", engine: "uxp", input: "1", timestamp: 5 },
          { requestId: "b", engine: "uxp" },
          null,
          { requestId: "c", engine: "extendscript", input: "2", result: { nope: 1 } },
        ],
        inputHistory: ["x", 2, null, "y"],
        settings: { ...defaults, fontSize: "big", engine: "uxp" },
      },
      defaults,
    );
    expect(state).toEqual({
      entries: [
        { requestId: "a", engine: "uxp", input: "1", timestamp: 5 },
        { requestId: "c", engine: "extendscript", input: "2", timestamp: 0 },
      ],
      inputHistory: ["x", "y"],
      settings: { ...defaults, engine: "uxp" },
    });
  });

  it("is null for a non-object; missing parts fall back", () => {
    expect(toConsoleState(null, defaults)).toBeNull();
    expect(toConsoleState([], defaults)).toBeNull();
    expect(toConsoleState({}, defaults)).toEqual({
      entries: [],
      inputHistory: [],
      settings: defaults,
    });
  });

  it("mergeSettings keeps each valid field over the defaults", () => {
    expect(mergeSettings(defaults, "x")).toBe(defaults);
    expect(
      mergeSettings(defaults, { initScripts: { uxp: "u", extendscript: 3 }, maxEntries: 50 }),
    ).toEqual({ ...defaults, initScripts: { uxp: "u", extendscript: "" }, maxEntries: 50 });
  });
});

describe("helperEndLineOf", () => {
  const req = {
    requestId: "a",
    engine: "extendscript",
    code: ["a", "b", "c"].join("\n"),
    input: "x",
  };
  it.for([1, 2, 3])("takes %j, a line of the code", (helperEndLine) => {
    expect(helperEndLineOf({ ...req, helperEndLine })).toBe(helperEndLine);
  });
  it.for([undefined, 0, -1, 2.5, 4, 1e9, NaN, Infinity, "1", null, true, {}, [1]])(
    "is 0 for %j",
    (helperEndLine) => {
      expect(helperEndLineOf({ ...req, helperEndLine })).toBe(0);
    },
  );
  it("is 0 without the field, without code, or for no request at all", () => {
    expect(helperEndLineOf(req)).toBe(0);
    expect(helperEndLineOf({ helperEndLine: 1 })).toBe(0);
    expect(helperEndLineOf({ helperEndLine: 1, code: 7 })).toBe(0);
    expect(helperEndLineOf(null)).toBe(0);
    expect(helperEndLineOf("x")).toBe(0);
  });
});

// Every kind the engines send must pass the bridge, or the UI shows "(malformed value)".
describe("envelopes: every kind", () => {
  const N = (response: number): Envelope => ({ dataType: "NUMBER", response });
  const S = (response: string): Envelope => ({ dataType: "STRING", response });
  const info = (members: Record<string, Envelope> = {}): Envelope => ({
    dataType: "REFLINFO",
    response: { name: "move", type: "method", dataType: "any", members },
  });
  // A Record, so that a kind added to messages.ts without a sample here does not compile.
  const ONE_OF_EACH: Record<Envelope["dataType"], Envelope> = {
    STRING: S("s"),
    NUMBER: N(1),
    BOOLEAN: { dataType: "BOOLEAN", response: true },
    BIGINT: { dataType: "BIGINT", response: "12" },
    SYMBOL: { dataType: "SYMBOL", response: "Symbol(s)" },
    REGEXP: { dataType: "REGEXP", response: "/a/" },
    UNDEFINED: { dataType: "UNDEFINED", response: "undefined" },
    NULL: { dataType: "NULL", response: "null" },
    ARRAY: { dataType: "ARRAY", response: [N(1)] },
    OBJECT: { dataType: "OBJECT", response: { a: N(1) }, className: "Foo", polyfill: true },
    MAP: { dataType: "MAP", response: [[S("k"), N(1)]], polyfill: true },
    SET: { dataType: "SET", response: [N(1)], polyfill: true },
    PROMISE: { dataType: "PROMISE", response: "Promise" },
    INSTANCE: { dataType: "INSTANCE", response: { className: "Socket", text: "x" } },
    FILE: { dataType: "FILE", response: "C:a.txt" },
    FOLDER: { dataType: "FOLDER", response: "C:\\" },
    XML: { dataType: "XML", response: "<a/>" },
    UNITVALUE: { dataType: "UNITVALUE", response: "12 mm" },
    REFLECTION: {
      dataType: "REFLECTION",
      response: {
        name: "Application",
        members: {
          methods: {
            dataType: "ARRAY",
            response: [info({ arguments: { dataType: "ARRAY", response: [] } })],
          },
        },
      },
    },
    REFLINFO: info({ description: S("d") }),
    FUNCTION: { dataType: "FUNCTION", response: { name: "map" }, polyfill: true },
    DATE: { dataType: "DATE", response: "today" },
    ENUM: { dataType: "ENUM", response: "A.B" },
    ERROR: { dataType: "ERROR", response: { name: "Error", message: "m" } },
    NATIVE: { dataType: "NATIVE", response: "Page" },
    COLLECTION: { dataType: "COLLECTION", response: "Pages (1)" },
    NTD: { dataType: "NTD", response: "NESTING TOO DEEP" },
    UKN: { dataType: "UKN", response: "?" },
  };

  it.for(Object.entries(ONE_OF_EACH))("%s passes the bridge unchanged", ([, env]) => {
    expect(isEnvelope(env)).toBe(true);
    expect(sanitizeEnvelope(env)).toBe(env);
    expect(toExecuteResult({ requestId: "a", ok: true, result: env })?.result).toBe(env);
  });

  it.for(["NaN", "Infinity", "-Infinity"])("a NUMBER named %s passes", (name) => {
    expect(isEnvelope({ dataType: "NUMBER", response: name })).toBe(true);
  });

  it.for<unknown>([
    { dataType: "NUMBER", response: "12" },
    { dataType: "MAP", response: [[N(1)]] },
    { dataType: "MAP", response: [N(1)] },
    { dataType: "SET", response: {} },
    { dataType: "OBJECT", response: {}, className: 3 },
    { dataType: "OBJECT", response: {}, polyfill: "yes" },
    { dataType: "FUNCTION", response: { name: "f" }, polyfill: false },
    { dataType: "INSTANCE", response: { text: "x" } },
    { dataType: "INSTANCE", response: "Socket" },
    { dataType: "REFLECTION", response: { name: "A" } },
    { dataType: "REFLINFO", response: { name: "a", type: "method", members: {} } },
    { dataType: "BIGINT", response: 12 },
    { dataType: "toString", response: "x" },
  ])("%j is malformed (negative)", (v) => {
    expect(isEnvelope(v)).toBe(false);
    expect(sanitizeEnvelope(v)).toEqual({ dataType: "UKN", response: "(malformed value)" });
  });

  it("repairs only the bad child of a Map, a Set or a Reflection, keeping its flags", () => {
    const BAD = { dataType: "STRING", response: 1 };
    const M = { dataType: "UKN", response: "(malformed value)" };
    expect(
      sanitizeEnvelope({ dataType: "MAP", polyfill: true, response: [[S("k"), BAD]] }),
    ).toEqual({ dataType: "MAP", polyfill: true, response: [[S("k"), M]] });
    expect(sanitizeEnvelope({ dataType: "SET", response: [N(1), BAD] })).toEqual({
      dataType: "SET",
      response: [N(1), M],
    });
    expect(
      sanitizeEnvelope({
        dataType: "REFLECTION",
        response: { name: "A", members: { a: BAD, b: N(1) } },
      }),
    ).toEqual({ dataType: "REFLECTION", response: { name: "A", members: { a: M, b: N(1) } } });
    expect(
      sanitizeEnvelope({ dataType: "OBJECT", className: "Foo", response: { a: BAD } }),
    ).toEqual({ dataType: "OBJECT", className: "Foo", response: { a: M } });
  });
});

describe("toasts", () => {
  it("isToastId knows the declared ids only", () => {
    expect(isToastId("uxp-returned-promise")).toBe(true);
    expect(isToastId("no-such-toast")).toBe(false);
    expect(isToastId(1)).toBe(false);
    expect(isToastId("toString")).toBe(false);
  });

  it("toToastIds keeps known ids, in order, once each; drops the rest", () => {
    expect(toToastIds(["uxp-returned-promise", "nope", 3, "uxp-returned-promise"])).toEqual([
      "uxp-returned-promise",
    ]);
    expect(toToastIds("uxp-returned-promise")).toEqual([]);
    expect(toToastIds(undefined)).toEqual([]);
  });

  it("settingsProblem accepts a list of strings and refuses anything else", () => {
    expect(settingsProblem({ ...defaults, hiddenToasts: [] })).toBeNull();
    expect(settingsProblem({ ...defaults, hiddenToasts: ["uxp-returned-promise"] })).toBeNull();
    expect(settingsProblem({ ...defaults, hiddenToasts: "uxp-returned-promise" })).toMatch(
      /hiddenToasts/,
    );
    expect(settingsProblem({ ...defaults, hiddenToasts: [1] })).toMatch(/hiddenToasts/);
  });

  it("mergeSettings keeps the known hidden ids and falls back on a non-list", () => {
    const withDefault = { ...defaults, hiddenToasts: [] };
    expect(
      mergeSettings(withDefault, { hiddenToasts: ["uxp-returned-promise", "gone"] }).hiddenToasts,
    ).toEqual(["uxp-returned-promise"]);
    expect(mergeSettings(withDefault, { hiddenToasts: { a: 1 } }).hiddenToasts).toEqual([]);
    expect(mergeSettings(withDefault, {}).hiddenToasts).toEqual([]);
  });

  it("toExecuteResult carries known toasts and drops bad ones", () => {
    const base = { requestId: "r", engine: "uxp", ok: true, logs: [], durationMs: 1 };
    expect(toExecuteResult({ ...base, toasts: ["uxp-returned-promise", "x"] })?.toasts).toEqual([
      "uxp-returned-promise",
    ]);
    expect(toExecuteResult({ ...base, toasts: "uxp-returned-promise" })).not.toHaveProperty(
      "toasts",
    );
    expect(toExecuteResult({ ...base, toasts: ["x"] })).not.toHaveProperty("toasts");
    expect(toExecuteResult(base)).not.toHaveProperty("toasts");
  });
});

describe("the Preferences dialog's payloads", () => {
  it("PREFS_LOAD_INIT: an engine; PREFS_SAVE_INIT: an engine and the text", () => {
    expect(prefsFileRequestProblem({ engine: "uxp" }, "load")).toBeNull();
    expect(prefsFileRequestProblem({ engine: "extendscript", text: "" }, "save")).toBeNull();
  });
  it.for([null, "x", {}, { engine: "perl" }, { engine: 7 }])("PREFS_LOAD_INIT refuses %j", (v) => {
    expect(prefsFileRequestProblem(v, "load")).not.toBeNull();
  });
  it.for([{ engine: "uxp" }, { engine: "uxp", text: 7 }, { engine: "perl", text: "x" }])(
    "PREFS_SAVE_INIT refuses %j (negative)",
    (v) => {
      expect(prefsFileRequestProblem(v, "save")).not.toBeNull();
    },
  );
  it("PREFS_COMMIT: complete settings; a bad category is not a problem", () => {
    expect(prefsCommitProblem({ settings: defaults, category: "nope" })).toBeNull();
    expect(prefsCommitProblem({ settings: { ...defaults, maxEntries: 1.5 } })).not.toBeNull();
    expect(prefsCommitProblem(7)).not.toBeNull();
  });
});

describe("console font and ligatures", () => {
  it("isConsoleFont takes the three bundled fonts and nothing else", () => {
    expect(Object.keys(CONSOLE_FONTS)).toEqual(["source-code-pro", "jetbrains-mono", "fira-code"]);
    for (const id of Object.keys(CONSOLE_FONTS)) expect(isConsoleFont(id)).toBe(true);
    for (const v of ["Source Code Pro", "hasklig", "", "toString", undefined, null, 1, {}]) {
      expect(isConsoleFont(v)).toBe(false);
    }
  });

  it("settingsProblem: both optional; a known font and a boolean pass, anything else is refused", () => {
    expect(settingsProblem(defaults)).toBeNull();
    expect(settingsProblem({ ...defaults, consoleFont: "fira-code", ligatures: true })).toBeNull();
    expect(settingsProblem({ ...defaults, consoleFont: "hasklig" })).toMatch(/consoleFont/);
    expect(settingsProblem({ ...defaults, consoleFont: 1 })).toMatch(/consoleFont/);
    expect(settingsProblem({ ...defaults, ligatures: "on" })).toMatch(/ligatures/);
    expect(settingsProblem({ ...defaults, ligatures: 1 })).toMatch(/ligatures/);
  });

  it("mergeSettings keeps valid values and falls back field by field", () => {
    const base = { ...defaults, consoleFont: "source-code-pro" as const, ligatures: false };
    expect(mergeSettings(base, { consoleFont: "jetbrains-mono", ligatures: true })).toMatchObject({
      consoleFont: "jetbrains-mono",
      ligatures: true,
    });
    expect(mergeSettings(base, { consoleFont: "hasklig", ligatures: "yes" })).toMatchObject({
      consoleFont: "source-code-pro",
      ligatures: false,
    });
  });
});

describe("the dictionary messages", () => {
  it("isDictionaryRequest takes the three actions only", () => {
    for (const action of ["status", "retry", "regenerate"]) {
      expect(isDictionaryRequest({ action })).toBe(true);
    }
    for (const bad of [undefined, null, {}, { action: "delete" }, { action: 1 }, "regenerate"]) {
      expect(isDictionaryRequest(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it("toDictionaryStatus keeps each well-formed state", () => {
    const ready = {
      state: "ready",
      url: "file:///d.json",
      appVersion: "21.6",
      domName: "21.4",
      domTime: "9-7-2026 19:29:54",
      classListHash: "ab",
      classes: 3,
      stale: false,
    };
    expect(toDictionaryStatus({ state: "checking" })).toEqual({ state: "checking" });
    expect(toDictionaryStatus({ state: "generating", done: 2, total: 5 })).toEqual({
      state: "generating",
      done: 2,
      total: 5,
    });
    expect(toDictionaryStatus(ready)).toEqual(ready);
    expect(toDictionaryStatus({ ...ready, url: null })).toMatchObject({ url: null });
    expect(toDictionaryStatus({ ...ready, stale: true })).toMatchObject({ stale: true });
    expect(toDictionaryStatus({ state: "failed", message: "x" })).toEqual({
      state: "failed",
      message: "x",
    });
  });

  it("toDictionaryStatus refuses anything else (negative)", () => {
    for (const bad of [
      null,
      "ready",
      { state: "done" },
      { state: "generating", done: 6, total: 5 },
      { state: "generating", done: -1, total: 5 },
      { state: "generating", done: 1.5, total: 5 },
      { state: "ready", url: 3, appVersion: "21", classListHash: "a", classes: 1 },
      { state: "ready", url: null, appVersion: "21", classListHash: "a" },
      { state: "ready", url: null, appVersion: "21", classListHash: "a", classes: 1, stale: false },
      {
        state: "ready",
        url: null,
        appVersion: "21",
        domName: "x",
        domTime: "y",
        classListHash: "a",
        classes: 1,
      },
      {
        state: "ready",
        url: null,
        appVersion: "21",
        domName: "x",
        domTime: "y",
        classListHash: "a",
        classes: 1,
        stale: "yes",
      },
      {
        state: "ready",
        url: null,
        appVersion: "21",
        domName: 4,
        domTime: "y",
        classListHash: "a",
        classes: 1,
        stale: false,
      },
      { state: "failed" },
    ]) {
      expect(toDictionaryStatus(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("toDictionaryText reads text or null, and flags a malformed payload", () => {
    expect(toDictionaryText({ text: "{}" })).toBe("{}");
    expect(toDictionaryText({ text: null })).toBeNull();
    expect(toDictionaryText({ text: 3 })).toBeUndefined();
    expect(toDictionaryText(null)).toBeUndefined();
  });
});

describe("the panel's contrast", () => {
  it("settingsProblem: optional, normal or high; anything else is refused, named", () => {
    for (const contrast of [undefined, "normal", "high"])
      expect(settingsProblem({ ...defaults, contrast }), String(contrast)).toBeNull();
    for (const contrast of ["loud", 1, null, true])
      expect(settingsProblem({ ...defaults, contrast }), String(contrast)).toMatch(/^contrast/);
  });

  it("mergeSettings keeps a valid contrast and drops a bad one", () => {
    expect(mergeSettings(defaults, { contrast: "high" }).contrast).toBe("high");
    expect(mergeSettings({ ...defaults, contrast: "high" }, { contrast: "loud" }).contrast).toBe(
      "high",
    );
  });

  it("mergeSettings takes the Inspector's contrast from before CC3-T88 when there is no panel one", () => {
    const old = { inspector: { ...DEFAULT_INSPECTOR_SETTINGS, contrast: "high" } };
    expect(mergeSettings(defaults, old).contrast).toBe("high");
    expect(mergeSettings(defaults, { ...old, contrast: "normal" }).contrast).toBe("normal");
    expect(
      mergeSettings(defaults, { inspector: { ...DEFAULT_INSPECTOR_SETTINGS, contrast: 3 } })
        .contrast,
    ).toBeUndefined();
  });

  it("the Inspector's settings no longer carry it", () => {
    const old = { ...DEFAULT_INSPECTOR_SETTINGS, contrast: "high" };
    expect(toInspectorSettings(old)).toEqual(DEFAULT_INSPECTOR_SETTINGS);
    expect(inspectorSettingsProblem(old)).toBeNull();
  });
});

describe("the Inspector's settings", () => {
  const d = DEFAULT_INSPECTOR_SETTINGS;

  it("settingsProblem: optional; the defaults pass; any bad field is refused, named", () => {
    expect(settingsProblem(defaults)).toBeNull();
    expect(settingsProblem({ ...defaults, inspector: d })).toBeNull();
    const bad: [string, unknown][] = [
      ["fontSize", 7],
      ["fontSize", 25],
      ["fontSize", 12.5],
      ["fontSize", "12"],
      ["density", "roomy"],
      ["memberOrder", "za"],
      ["help", "all"],
      ["advancedSearch", "yes"],
      ["enumCodes", 0],
      ["fullSignature", null],
    ];
    for (const [key, value] of bad) {
      expect(settingsProblem({ ...defaults, inspector: { ...d, [key]: value } }), key).toMatch(
        new RegExp(`^inspector: ${key}`),
      );
    }
    expect(settingsProblem({ ...defaults, inspector: "compact" })).toMatch(/inspector/);
    expect(inspectorSettingsProblem({ ...d, density: undefined })).toMatch(/density/);
  });

  it("toInspectorSettings and mergeSettings keep the good fields and default the bad ones", () => {
    expect(toInspectorSettings(undefined)).toEqual(d);
    expect(toInspectorSettings({ density: "comfortable", fontSize: 99, help: "full" })).toEqual({
      ...d,
      density: "comfortable",
      help: "full",
    });
    expect(
      mergeSettings(defaults, { inspector: { memberOrder: "declared", enumCodes: "no" } }),
    ).toMatchObject({ inspector: { ...d, memberOrder: "declared" } });
    expect(mergeSettings(defaults, { inspector: 3 }).inspector).toBeUndefined();
  });

  it("the Preferences dialog has an Inspector page", () => {
    expect(isPrefsCategory("inspector")).toBe(true);
    expect(isPrefsCategory("inspectors")).toBe(false);
  });
});

describe("agents", () => {
  const base = { requestId: "r", engine: "uxp", code: "1", input: "1" };

  it("an EXECUTE may carry an agent origin; a malformed one is refused", () => {
    expect(executeRequestProblem({ ...base, origin: { kind: "agent", client: "x" } })).toBeNull();
    for (const origin of [
      { kind: "user", client: "x" },
      { kind: "agent" },
      { kind: "agent", client: "" },
      { kind: "agent", client: "x".repeat(65) },
      "agent",
      null,
    ])
      expect(executeRequestProblem({ ...base, origin })).toBe("malformed origin");
  });

  it("isAgentOrigin counts code points, not UTF-16 units", () => {
    expect(isAgentOrigin({ kind: "agent", client: "😀".repeat(64) })).toBe(true);
    expect(isAgentOrigin({ kind: "agent", client: "😀".repeat(65) })).toBe(false);
  });

  it("allowAgents is a boolean when present, and only true allows", () => {
    expect(settingsProblem({ ...defaults, allowAgents: true })).toBeNull();
    expect(settingsProblem({ ...defaults, allowAgents: "yes" })).toBe(
      "allowAgents is not a boolean",
    );
    expect(agentsAllowed({ ...defaults, allowAgents: true })).toBe(true);
    for (const v of [{ ...defaults }, { ...defaults, allowAgents: "true" }, null, "x"])
      expect(agentsAllowed(v)).toBe(false);
  });

  it("mergeSettings keeps a valid allowAgents and drops a bad one", () => {
    expect(mergeSettings(defaults, { allowAgents: true }).allowAgents).toBe(true);
    expect(mergeSettings(defaults, { allowAgents: 1 }).allowAgents).toBeUndefined();
  });

  it("restoreDock is a boolean when present; a bad one is dropped", () => {
    expect(settingsProblem({ ...defaults, restoreDock: false })).toBeNull();
    expect(settingsProblem({ ...defaults, restoreDock: "no" })).toBe(
      "restoreDock is not a boolean",
    );
    expect(mergeSettings(defaults, { restoreDock: false }).restoreDock).toBe(false);
    expect(mergeSettings(defaults, { restoreDock: 0 }).restoreDock).toBeUndefined();
  });

  it("the Preferences dialog has an AI agents page", () => {
    expect(isPrefsCategory("agents")).toBe(true);
  });

  it("a restored entry keeps a valid origin, and drops a bad one", () => {
    const entry = { requestId: "r", engine: "uxp", input: "1", timestamp: 1 };
    expect(toConsoleEntry({ ...entry, origin: { kind: "agent", client: "c" } })?.origin).toEqual({
      kind: "agent",
      client: "c",
    });
    expect(toConsoleEntry({ ...entry, origin: { kind: "agent", client: 5 } })).not.toHaveProperty(
      "origin",
    );
  });

  it("a sandbox goes with an agent's run only, its paths checked", () => {
    const run = { requestId: "r", engine: "uxp", code: "1", input: "1" };
    const origin = { kind: "agent", client: "c" };
    const sandbox = { path: "C:/Temp/cc3-sandbox-1.indd" };
    expect(executeRequestProblem({ ...run, origin, sandbox })).toBeNull();
    expect(
      executeRequestProblem({
        ...run,
        origin,
        sandbox: { ...sandbox, render: { path: "C:/Temp/a.png", page: 1 } },
      }),
    ).toBeNull();
    expect(executeRequestProblem({ ...run, sandbox })).toBe("a sandbox without an agent origin");
    for (const bad of [null, {}, { path: "C:/Temp/a.png" }, { path: "a.indd" }, true])
      expect(executeRequestProblem({ ...run, origin, sandbox: bad })).toBe("malformed sandbox");
  });

  it("an origin may say sandbox: true, nothing else (negative)", () => {
    expect(isAgentOrigin({ kind: "agent", client: "c", sandbox: true })).toBe(true);
    expect(isAgentOrigin({ kind: "agent", client: "c", sandbox: false })).toBe(false);
    expect(isAgentOrigin({ kind: "agent", client: "c", sandbox: "yes" })).toBe(false);
  });

  it("a restored entry keeps its sandbox origin, and only a true one", () => {
    const entry = { requestId: "r", engine: "uxp", input: "1", timestamp: 1 };
    expect(
      toConsoleEntry({ ...entry, origin: { kind: "agent", client: "c", sandbox: true } })?.origin,
    ).toEqual({ kind: "agent", client: "c", sandbox: true });
    expect(toConsoleEntry({ ...entry, origin: { kind: "agent", client: "c" } })?.origin).toEqual({
      kind: "agent",
      client: "c",
    });
  });

  it("agentCallId is the callId when it is a non-empty string", () => {
    expect(agentCallId({ callId: "c1", tool: "x" })).toBe("c1");
    for (const v of [
      { callId: "" },
      { callId: 1 },
      { callId: null },
      {},
      null,
      undefined,
      "c1",
      [],
    ])
      expect(agentCallId(v)).toBeNull();
  });

  it("inspect's args take agent-link's limits", () => {
    expect(isAgentInspectArgs({})).toBe(true);
    expect(
      isAgentInspectArgs({ target: "/document[@id=1]", property: "pages", offset: 0, limit: 500 }),
    ).toBe(true);
    for (const v of [
      null,
      undefined,
      "x",
      { target: "" },
      { target: 5 },
      { property: "" },
      { target: "x".repeat(4097) },
      { offset: -1 },
      { offset: 0.5 },
      { limit: 0 },
      { limit: 501 },
    ])
      expect(isAgentInspectArgs(v)).toBe(false);
  });

  it("render's args need an absolute .png path, and take render's limits", () => {
    const path = "C:/Users/v/AppData/Local/Temp/cc3-render-1.png";
    expect(isAgentRenderArgs({ path })).toBe(true);
    expect(
      isAgentRenderArgs({ path, document: "/document[@id=1]", page: 2, spread: false, size: 4000 }),
    ).toBe(true);
    for (const v of [
      {},
      { path: "relative.png" },
      { path: "C:/x/y.jpg" },
      { path: "C:/x/y\r.png" },
      { path, document: "" },
      { path, document: "x".repeat(4097) },
      { path, page: 0 },
      { path, page: "1" },
      { path, spread: 1 },
      { path, size: 99 },
      { path, size: 4001 },
      null,
    ])
      expect(isAgentRenderArgs(v)).toBe(false);
  });

  it("highlight's args need a specifier; zoom is a boolean", () => {
    const target = "/document[@id=1]//rectangle[@id=9]";
    expect(isAgentHighlightArgs({ target })).toBe(true);
    expect(isAgentHighlightArgs({ target, zoom: false })).toBe(true);
    for (const v of [
      {},
      { target: "" },
      { target: 5 },
      { target: "x".repeat(4097) },
      { target, zoom: "no" },
      null,
    ])
      expect(isAgentHighlightArgs(v)).toBe(false);
  });

  it("outline's args: an optional document and limit", () => {
    expect(isAgentOutlineArgs({})).toBe(true);
    expect(isAgentOutlineArgs({ document: "/document[@id=1]", limit: 500 })).toBe(true);
    for (const bad of [
      null,
      undefined,
      { document: "" },
      { document: 1 },
      { limit: 0 },
      { limit: 501 },
      { limit: 2.5 },
    ])
      expect(isAgentOutlineArgs(bad)).toBe(false);
  });

  it("toAgentAnswer: a value, an error, or an answer with neither", () => {
    expect(toAgentAnswer({ callId: "c", value: { documents: [] } })).toEqual({
      callId: "c",
      value: { documents: [] },
    });
    expect(toAgentAnswer({ callId: "c", error: "off" })).toEqual({ callId: "c", error: "off" });
    // Neither: the caller words the error, knowing the tool.
    expect(toAgentAnswer({ callId: "c" })).toEqual({ callId: "c", error: undefined });
    expect(toAgentAnswer({ callId: "c", value: "text" })).toEqual({
      callId: "c",
      error: undefined,
    });
    expect(toAgentAnswer({ callId: "c", value: null, error: 5 })).toEqual({
      callId: "c",
      error: undefined,
    });
    expect(toAgentAnswer({ callId: "c", value: {}, error: "x" })).toEqual({
      callId: "c",
      value: {},
    });
    for (const v of [
      { value: {} },
      { callId: "", value: {} },
      { callId: 1, error: "x" },
      null,
      "c",
    ])
      expect(toAgentAnswer(v)).toBeNull();
  });

  describe("toAgentHelpers", () => {
    const panel = { year: 2025, appVersion: "20.5", major: 20, cc3Version: "1.0.0" };
    const helper = { helperId: "a", port: 5000, token: "t", client: "c" };

    it("keeps valid helpers, drops bad ones and duplicates", () => {
      expect(
        toAgentHelpers({
          panel,
          helpers: [
            helper,
            { ...helper, helperId: "b", port: 0 },
            { ...helper, helperId: "c", port: 70000 },
            { ...helper, helperId: "" },
            { ...helper, token: 1 },
            helper,
            "x",
          ],
        }),
      ).toEqual({ panel, helpers: [helper] });
    });

    it("is null without a valid panel or list", () => {
      expect(toAgentHelpers({ panel: { ...panel, year: "2025" }, helpers: [] })).toBeNull();
      expect(toAgentHelpers({ panel, helpers: "none" })).toBeNull();
      expect(toAgentHelpers(null)).toBeNull();
    });
  });
});

describe("the settings table", () => {
  it("DEFAULT_SETTINGS is a complete, valid ConsoleSettings", () => {
    expect(settingsProblem(DEFAULT_SETTINGS)).toBeNull();
    expect(DEFAULT_SETTINGS).toMatchObject({ maxEntries: 10_000, maxHistory: 10_000, maxDepth: 4 });
  });

  it("settings written by an older build load: absent fields take the defaults, the rest stay", () => {
    const older = { engine: "uxp", fontSize: 18, initScripts: { uxp: "a", extendscript: "b" } };
    expect(settingsProblem({ ...older, undoPerCommand: false, transpileBypass: true })).toBeNull();
    expect(mergeSettings(DEFAULT_SETTINGS, older)).toEqual({
      ...DEFAULT_SETTINGS,
      ...older,
    });
  });

  it.for(["engine", "fontSize", "initScripts", "undoPerCommand", "transpileBypass"] as const)(
    "refuses settings without %s (negative)",
    (key) => {
      const { [key]: _, ...without } = DEFAULT_SETTINGS;
      expect(settingsProblem(without)).toMatch(new RegExp(key));
    },
  );

  it.for([
    "maxEntries",
    "maxHistory",
    "maxDepth",
    "hiddenToasts",
    "consoleFont",
    "ligatures",
  ] as const)(
    "accepts settings without %s, and a merge fills it (an older build never wrote it)",
    (key) => {
      const { [key]: _, ...without } = DEFAULT_SETTINGS;
      expect(settingsProblem(without)).toBeNull();
      expect(mergeSettings(DEFAULT_SETTINGS, without)[key]).toEqual(DEFAULT_SETTINGS[key]);
    },
  );

  it("a bad value is named by the strict check and repaired field by field by the merge (negative)", () => {
    const bad = { ...DEFAULT_SETTINGS, maxEntries: 0, maxHistory: 7, ligatures: "on" };
    expect(settingsProblem(bad)).toMatch(/^maxEntries/);
    expect(mergeSettings(DEFAULT_SETTINGS, bad)).toEqual({ ...DEFAULT_SETTINGS, maxHistory: 7 });
  });
});

describe("failedResult", () => {
  it("is an error result with the message, no logs and no time by default", () => {
    expect(failedResult("r1", "uxp", "boom")).toEqual({
      requestId: "r1",
      engine: "uxp",
      ok: false,
      error: { dataType: "ERROR", response: { name: "Error", message: "boom" } },
      logs: [],
      durationMs: 0,
    });
  });

  it("carries the duration and logs it is given", () => {
    const logs = [{ level: "log" as const, parts: [], source: "x" }] as never;
    const r = failedResult("r2", "extendscript", "m", 12, logs);
    expect(r.durationMs).toBe(12);
    expect(r.logs).toBe(logs);
  });

  it("negative: it never reports ok or a value", () => {
    const r = failedResult("r3", "uxp", "");
    expect(r.ok).toBe(false);
    expect(r.result).toBeUndefined();
  });
});
