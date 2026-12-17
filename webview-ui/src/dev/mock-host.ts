import {
  isPrefsCategory,
  maxDepthOf,
  prefsCommitProblem,
  prefsFileRequestProblem,
} from "../../../types/guards";
import { answerProbeRequest, answerProbeUpload } from "../../../types/probe";
import { makeFixtureState } from "./fixtures";
import { resultPath } from "../../../src/console/result-path";
import { usesSessionMemory } from "../../../src/console/session-memory";
import { ABANDONED_MESSAGE } from "../../../src/console/abandoned";
import type { Dictionary } from "../../../types/dictionary";
import {
  toTelemetryChoice,
  type TelemetryChoice,
  type TelemetryView,
} from "../../../types/telemetry-protocol";
import inspectorFixture from "./inspector-fixture.json";
import type {
  ConsoleEntry,
  ConsoleState,
  Envelope,
  ExecuteLogEntry,
  ExecuteRequest,
  ExecuteResult,
  ToastId,
  ConsoleEngine,
  DictionaryStatusMessage,
  ID_to_UI,
  PrefsCategory,
  UiTheme,
} from "../../../types/messages";

/**
 * Stands in for the plugin's host in the browser harness. EXECUTE runs the typed code in the
 * browser, so the values are the browser's own and not InDesign's.
 */

const STORAGE_KEY = "cc3-mock-state";
const THEME_KEY = "cc3-mock-theme";

export interface MockHostOptions {
  /** The delay between messages. With 0 they keep their order. */
  latencyMs?: number;
  persist?: boolean;
  toolbar?: boolean;
  /** Used instead of the stored state, for example to test a very large history. */
  initialState?: ConsoleState;
  /** `ready`, the default, acts as if the cache were current, so no overlay shows. */
  dictionary?: "ready" | "generate" | "fail";
  /**
   * Makes the first `ready` stale, so the panel offers the update. The default is the
   * page's `?stale` query.
   */
  dictionaryStale?: boolean;
  /**
   * `ask` shows the first-run form, `decided` is a user who shares nothing, and `off` is a build
   * without usage data. The default is the page's `?telemetry` query, then `decided`.
   * `?notice=1` adds the incident notice.
   */
  telemetry?: "ask" | "decided" | "off";
}

function mockUsage(mode: "ask" | "decided" | "off", notice: number | null): TelemetryView | null {
  if (mode === "off") return null;
  return {
    ask: mode === "ask" ? ["versions", "coinstalled", "features"] : null,
    offered: ["versions", "coinstalled", "features"],
    choice: mode === "ask" ? null : { share: false, fields: [] },
    features: [
      { name: "console_runs_extendscript", description: "Console runs in the ExtendScript engine" },
      { name: "console_runs_uxp", description: "Console runs in the UXP engine" },
      {
        name: "agent_runs",
        description: "Runs sent by an AI agent, also counted in their engine's runs",
      },
      { name: "inspector_pages", description: "Inspector pages visited, as a single total" },
    ],
    installId: null,
    forgetPending: false,
    lastSent: null,
    notice,
    beta: false,
  };
}

interface UxpHostShim {
  postMessage: (msg: { action: string; payload: unknown }) => void;
}

let installed = false;
let timers: ReturnType<typeof setTimeout>[] = [];
let toolbarEl: HTMLElement | null = null;
let closeMockPrefs: (() => void) | null = null;

function later(fn: () => void, ms: number) {
  timers.push(setTimeout(fn, ms));
}

/** A value that a browser cannot make: an InDesign object, a collection or an enum. */
class MockValue {
  constructor(readonly envelope: Envelope) {}
}

/**
 * For typed code: `cc3Mock.native("TextFrame")`, `cc3Mock.collection("Pages (3)")`,
 * `cc3Mock.enum("Justification.LEFT_ALIGN")`.
 */
const cc3Mock = {
  native: (cls: string) => new MockValue({ dataType: "NATIVE", response: cls }),
  collection: (text: string) => new MockValue({ dataType: "COLLECTION", response: text }),
  enum: (text: string) => new MockValue({ dataType: "ENUM", response: text }),
};

/** As in the engines, the level below `maxDepth` becomes NTD. */
function toEnvelope(value: unknown, maxDepth: number, depth = 0): Envelope {
  if (value instanceof MockValue) return value.envelope;
  if (value === undefined) return { dataType: "UNDEFINED", response: "undefined" };
  if (value === null) return { dataType: "NULL", response: "null" };
  switch (typeof value) {
    case "string":
      return { dataType: "STRING", response: value };
    case "number":
      // The engines send NaN and the infinities by name.
      return {
        dataType: "NUMBER",
        response: Number.isFinite(value)
          ? value
          : Number.isNaN(value)
            ? "NaN"
            : value > 0
              ? "Infinity"
              : "-Infinity",
      };
    case "bigint":
      return { dataType: "BIGINT", response: String(value) };
    case "symbol":
      return { dataType: "SYMBOL", response: String(value) };
    case "boolean":
      return { dataType: "BOOLEAN", response: value };
    case "function":
      return { dataType: "FUNCTION", response: { name: value.name || "anonymous" } };
  }
  if (value instanceof RegExp) return { dataType: "REGEXP", response: String(value) };
  if (value instanceof Date) return { dataType: "DATE", response: value.toLocaleString() };
  if (value instanceof Error) {
    return {
      dataType: "ERROR",
      response: { name: value.name || "Error", message: value.message },
    };
  }
  if (depth >= maxDepth) return { dataType: "NTD", response: "NESTING TOO DEEP" };
  if (Array.isArray(value)) {
    return { dataType: "ARRAY", response: value.map((v) => toEnvelope(v, maxDepth, depth + 1)) };
  }
  const child = (v: unknown) => toEnvelope(v, maxDepth, depth + 1);
  if (value instanceof Map) {
    return { dataType: "MAP", response: [...value].map(([k, v]) => [child(k), child(v)]) };
  }
  if (value instanceof Set) return { dataType: "SET", response: [...value].map(child) };
  if (value instanceof Promise) return { dataType: "PROMISE", response: "Promise" };
  const entries = Object.entries(value as Record<string, unknown>);
  const ctor = (value as { constructor?: { name?: unknown } }).constructor;
  const className = typeof ctor?.name === "string" ? ctor.name : "Object";
  if (entries.length === 0 && className !== "Object") {
    return { dataType: "INSTANCE", response: { className } };
  }
  const out: Record<string, Envelope> = {};
  for (const [k, v] of entries) out[k] = child(v);
  return className === "Object"
    ? { dataType: "OBJECT", response: out }
    : { dataType: "OBJECT", response: out, className };
}

interface EvalOutcome {
  ok: boolean;
  result?: Envelope;
  error?: Envelope;
  logs: ExecuteLogEntry[];
  promise?: boolean;
}

/** The same toasts as the host raises for a UXP command. */
function uxpToasts(code: string, outcome: EvalOutcome): { toasts?: ToastId[] } {
  const toasts: ToastId[] = [];
  if (outcome.promise) toasts.push("uxp-returned-promise");
  if (usesSessionMemory(code)) toasts.push("uxp-no-session-memory");
  return toasts.length > 0 ? { toasts } : {};
}

function evaluate(code: string, maxDepth: number): EvalOutcome {
  const logs: ExecuteLogEntry[] = [];
  const capture =
    (level: ExecuteLogEntry["level"]) =>
    (...args: unknown[]) => {
      logs.push({ level, parts: args.map((a) => toEnvelope(a, maxDepth)) });
    };
  const mockConsole = {
    log: capture("log"),
    info: capture("info"),
    warn: capture("warn"),
    error: capture("error"),
  };
  // An indirect eval gives the last expression's value even for statements, as the ES engine does.
  // A `return (...)` wrap would break on the semicolons that Babel adds.
  const realConsole = window.console;
  try {
    (window as { console: unknown }).console = mockConsole;
    // eslint-disable-next-line no-eval -- the mock host IS a dev-only eval REPL
    const value: unknown = (0, eval)(code);
    return {
      ok: true,
      logs,
      result: toEnvelope(value, maxDepth),
      promise: value instanceof Promise,
    };
  } catch (runtimeError) {
    const e = runtimeError as Error;
    return {
      ok: false,
      logs,
      error: {
        dataType: "ERROR",
        response: {
          name: e.name || "Error",
          message: e.message || String(e),
          stack:
            typeof e.stack === "string" ? e.stack.split("\n").slice(0, 4).join("\n") : undefined,
        },
      },
    };
  } finally {
    (window as { console: unknown }).console = realConsole;
  }
}

/** The host's default size for the dialog (src/preferences/dialog.ts). */
const PREFS_BOX = { width: 720, height: 520 };

/**
 * For the page in the Preferences iframe: sends every message up to the panel's page, where the
 * mock host runs.
 */
export function installPrefsFrameShim(): void {
  (window as unknown as { uxpHost: UxpHostShim }).uxpHost = {
    postMessage(msg) {
      window.parent.postMessage({ ...msg, cc3Prefs: true }, "*");
    },
  };
}

export function installMockHost(options: MockHostOptions = {}): void {
  if (installed) return;
  installed = true;
  const { latencyMs = 120, persist = true, toolbar = true, initialState } = options;
  const query = new URLSearchParams(location.search);
  const usageMode =
    options.telemetry ??
    (["ask", "decided", "off"].includes(query.get("telemetry") ?? "")
      ? (query.get("telemetry") as "ask" | "decided" | "off")
      : "decided");
  let usage = mockUsage(usageMode, query.get("notice") === "1" ? 1 : null);
  const usageLog = {
    counts: [] as string[],
    answers: [] as TelemetryChoice[],
    opened: [] as string[],
  };
  (window as unknown as { __cc3MockUsage?: typeof usageLog }).__cc3MockUsage = usageLog;
  const applyUsage = (choice: TelemetryChoice) => {
    if (!usage) return;
    const sharing = usage.choice?.share === true;
    usage = {
      ...usage,
      ask: null,
      choice,
      installId: choice.share
        ? sharing
          ? usage.installId
          : "0123456789abcdef0123456789abcdef"
        : null,
      lastSent: choice.share
        ? (usage.lastSent ?? {
            date: "2026-10-15",
            body: JSON.stringify({
              schema: 1,
              plugin: "COMMAND_CONSOLE_III",
              id: "0123456789abcdef0123456789abcdef",
              date: "2026-10-14",
              consent: { version: 1, fields: choice.fields },
            }),
          })
        : null,
      forgetPending: false,
    };
  };
  (window as unknown as { cc3Mock: typeof cc3Mock }).cc3Mock = cc3Mock;

  const send = <K extends keyof ID_to_UI>(action: K, payload: ID_to_UI[K]) => {
    window.postMessage({ action, payload }, "*");
  };

  // `?agent=<port>:<token>[:<client>]` acts as one helper's pairing file. It is listed while Allow
  // agents is on.
  const agentParam = /^(\d+):([0-9a-f]{64})(?::(.+))?$/.exec(query.get("agent") ?? "");
  const agentsAllowed = () => state.settings.allowAgents === true;
  const sendAgents = () =>
    send("AGENT_HELPERS", {
      panel: { year: 2026, appVersion: "21.6.0.57", major: 21, cc3Version: "0.0.0-harness" },
      helpers:
        agentParam && agentsAllowed()
          ? [
              {
                helperId: "harness-helper",
                port: Number(agentParam[1]),
                token: agentParam[2]!,
                client: agentParam[3] ?? "agent",
              },
            ]
          : [],
    });
  const AGENTS_OFF =
    "Agents are not allowed in this InDesign: turn on Preferences › AI agents › Allow agents.";
  const MOCK_RENDER_ERROR = "The browser harness has no InDesign to render with";
  const MOCK_OUTLINE_ERROR = "The browser harness has no document to outline";
  // The only object that highlight finds.
  const MOCK_FRAME = "/document[@id=1]//text-frame[@id=231]";
  const MOCK_NOTHING = "Nothing has that specifier: the object may have been deleted";
  // For tests: sends the host's selection event.
  (window as unknown as { __cc3MockSelect?: (label: string | null) => void }).__cc3MockSelect = (
    label,
  ) => send("SELECTION_CHANGED", label);
  // For tests: acts as an edit of the init script's file outside the dialog.
  (
    window as unknown as { __cc3MockInitFile?: (engine: ConsoleEngine, text: string) => void }
  ).__cc3MockInitFile = (engine, text) => {
    state.settings = {
      ...state.settings,
      initScripts: { ...state.settings.initScripts, [engine]: text },
    };
    persistState();
  };

  // The browser has no file to fetch, so `url` is null and the page asks for the dictionary over
  // the bridge.
  const fixtureDictionary = loadDictionary();
  const dictionaryReady = fixtureDictionary.then((d): DictionaryStatusMessage => ({
    state: "ready",
    url: null,
    appVersion: d.app.version,
    domName: "21.4",
    domTime: "9-7-2026 19:29:54",
    classListHash: d.classListHash,
    classes: d.classes.length,
    stale: false,
  }));
  let dictionaryStale =
    options.dictionaryStale ?? new URLSearchParams(location.search).has("stale");
  let dictionaryStatus: DictionaryStatusMessage | null = null;
  let dictionaryStart = options.dictionary ?? "ready";
  const setDictionary = (s: DictionaryStatusMessage) => {
    dictionaryStatus = s;
    send("DICTIONARY_STATUS", s);
  };
  /** Reports progress as the host does, in batches of 50 classes. */
  const generateDictionary = (fail: boolean) => {
    const total = 1100;
    setDictionary({ state: "generating", done: 0, total });
    for (let done = 50, step = 1; done <= total; done += 50, step++) {
      const at = done;
      later(() => {
        if (fail && at > total / 2) return;
        setDictionary({ state: "generating", done: at, total });
      }, latencyMs * step);
    }
    later(
      () => {
        if (fail)
          setDictionary({
            state: "failed",
            message: "Error: doScript failed: a modal dialog is open in InDesign",
          });
        else {
          dictionaryStale = false;
          dictionaryReady.then(setDictionary, dictionaryFailed);
        }
      },
      latencyMs * (total / 50 + 1),
    );
  };
  // Every use of `dictionaryReady` needs this, because a `?dictionary=full` file can be bad.
  const dictionaryFailed = (e: unknown) =>
    setDictionary({
      state: "failed",
      message: `The mock host's dictionary did not load: ${String(e)}`,
    });
  const startDictionary = () => {
    const start = dictionaryStart;
    dictionaryStart = "ready";
    if (start === "ready")
      dictionaryReady.then(
        (r) => setDictionary(r.state === "ready" ? { ...r, stale: dictionaryStale } : r),
        dictionaryFailed,
      );
    else generateDictionary(start === "fail");
  };

  let state: ConsoleState = (() => {
    if (initialState) return initialState;
    if (persist) {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw) as ConsoleState;
      } catch {
        // fall through to fixtures
      }
    }
    return makeFixtureState();
  })();
  let theme: UiTheme = (persist && (localStorage.getItem(THEME_KEY) as UiTheme)) || "dark";

  // The title bar's x acts as the native close, which stores nothing.
  let prefs: { frame: HTMLIFrameElement; overlay: HTMLElement; stop: () => void } | null = null;
  let lastCategory: PrefsCategory = "general";
  let prefsToFrame: (<K extends keyof ID_to_UI>(a: K, p: ID_to_UI[K]) => void) | null = null;

  /** The init scripts when the dialog opened. OK writes only the ones changed since. */
  let initOpened: ConsoleState["settings"]["initScripts"] | null = null;
  const closePrefs = () => {
    prefs?.stop();
    prefs?.overlay.remove();
    prefs = null;
    initOpened = null;
  };

  closeMockPrefs = closePrefs;

  /** What the dialog reopens on after a regeneration, as the host's PrefsResume. */
  type Resume = {
    settings: ConsoleState["settings"];
    category: PrefsCategory;
    telemetry?: TelemetryChoice;
    initOpened?: ConsoleState["settings"]["initScripts"];
  };
  let resume: Resume | null = null;

  const openPrefs = () => {
    if (prefs) return;
    const overlay = document.createElement("div");
    overlay.dataset.mockPrefs = "";
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:9000;background:#0007;display:flex;align-items:center;" +
      "justify-content:center";
    const box = document.createElement("div");
    box.style.cssText =
      `width:min(${PREFS_BOX.width}px,96vw);height:min(${PREFS_BOX.height}px,96vh);display:flex;` +
      "flex-direction:column;background:#f3f3f3;box-shadow:0 8px 40px #000a;";
    const titleBar = document.createElement("div");
    titleBar.style.cssText =
      "display:flex;align-items:center;height:30px;padding-left:10px;font:12px system-ui;" +
      "color:#111;background:#f3f3f3";
    const title = document.createElement("span");
    title.textContent = "Command Console Preferences";
    const x = document.createElement("button");
    x.textContent = "✕";
    x.title = "Close";
    x.dataset.mockPrefsClose = "";
    x.style.cssText =
      "margin-left:auto;width:46px;height:30px;border:0;background:transparent;color:#111;cursor:pointer";
    x.addEventListener("click", closePrefs);
    titleBar.append(title, x);
    const frame = document.createElement("iframe");
    frame.title = "Preferences dialog";
    frame.src = new URL("prefs.html", window.location.href).href;
    frame.style.cssText = "flex:1;min-height:0;border:0;width:100%";
    box.append(titleBar, frame);
    overlay.append(box);
    document.body.appendChild(overlay);

    const toFrame = <K extends keyof ID_to_UI>(action: K, payload: ID_to_UI[K]) =>
      frame.contentWindow?.postMessage({ action, payload }, "*");
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== frame.contentWindow) return;
      const data = ev.data as { action?: string; payload?: unknown; cc3Prefs?: boolean } | null;
      if (!data?.cc3Prefs) return;
      switch (data.action) {
        case "PREFS_READY":
          initOpened = resume?.initOpened ?? { ...state.settings.initScripts };
          toFrame("THEME_CHANGED", theme);
          toFrame("PREFS_INIT", {
            settings: resume?.settings ?? state.settings,
            category: resume?.category ?? lastCategory,
            dictionary: dictionaryStatus,
            telemetry: usage,
            ...(resume?.telemetry ? { telemetryDraft: resume.telemetry } : {}),
          });
          resume = null;
          break;
        case "PREFS_COMMIT": {
          const problem = prefsCommitProblem(data.payload);
          if (problem !== null) {
            console.warn(`[mock host] Ignored malformed PREFS_COMMIT: ${problem}`);
            break;
          }
          const { settings, category } = data.payload as {
            settings: ConsoleState["settings"];
            category: unknown;
          };
          if (isPrefsCategory(category)) lastCategory = category;
          // As in the host, the engine and the display filter stay as stored, and an init script
          // that was not changed in the dialog stays as its file is now.
          const opened = initOpened ?? state.settings.initScripts;
          const initScripts = { ...settings.initScripts };
          for (const engine of ["extendscript", "uxp"] as const)
            if (initScripts[engine] === opened[engine])
              initScripts[engine] = state.settings.initScripts[engine];
          const next = { ...settings, initScripts, engine: state.settings.engine };
          if (state.settings.displayFilter === undefined) delete next.displayFilter;
          else next.displayFilter = state.settings.displayFilter;
          state.settings = next;
          // As in the host's store, a lowered cap drops the oldest at once.
          state.entries = state.entries.slice(-next.maxEntries);
          state.inputHistory = state.inputHistory.slice(-next.maxHistory);
          persistState();
          closePrefs();
          send("SETTINGS_CHANGED", next);
          sendAgents();
          const usageChoice = toTelemetryChoice(
            (data.payload as { telemetry?: unknown }).telemetry ?? null,
          );
          if (usageChoice) {
            applyUsage(usageChoice);
            send("TELEMETRY_STATE", usage);
          }
          break;
        }
        // A test sets the picker's answer in `window.__cc3MockPick`: a script's text, "cancel" or
        // "error". The default is a small script.
        case "PREFS_LOAD_INIT":
        case "PREFS_SAVE_INIT": {
          const kind = data.action === "PREFS_LOAD_INIT" ? "load" : "save";
          if (prefsFileRequestProblem(data.payload, kind) !== null) break;
          const req = data.payload as { engine: ConsoleEngine; text?: string };
          const pick = (window as unknown as { __cc3MockPick?: string }).__cc3MockPick;
          let done: ID_to_UI["PREFS_FILE_DONE"] = { engine: req.engine };
          if (kind === "load") {
            if (pick === "error")
              done = { ...done, notice: "Could not load the file: mock failure" };
            else if (pick !== "cancel")
              done = { ...done, text: pick ?? "// loaded from a file\nvar loaded = 1;\n" };
          } else {
            (window as unknown as { __cc3MockSaved?: string }).__cc3MockSaved = req.text;
            if (pick === "error")
              done = { ...done, notice: "Could not save the file: mock failure" };
          }
          later(() => toFrame("PREFS_FILE_DONE", done), 30);
          break;
        }
        // The dialog closes for the generation and reopens on the draft.
        case "PREFS_REGENERATE": {
          const req = data.payload as {
            settings: ConsoleState["settings"];
            category: PrefsCategory;
          };
          if (!req || prefsCommitProblem(req) !== null) break;
          const opened = initOpened;
          closePrefs();
          resume = {
            settings: req.settings,
            category: req.category,
            ...(opened ? { initOpened: opened } : {}),
            telemetry:
              toTelemetryChoice((req as { telemetry?: unknown }).telemetry ?? null) ?? undefined,
          };
          generateDictionary(false);
          later(openPrefs, latencyMs * (1100 / 50 + 2) + 30);
          break;
        }
        case "TELEMETRY_OPEN": {
          const link = (data.payload as { link?: unknown } | null)?.link;
          if (typeof link === "string") usageLog.opened.push(link);
          break;
        }
        case "PREFS_CANCEL": {
          const category = (data.payload as { category?: unknown } | null)?.category;
          if (isPrefsCategory(category)) lastCategory = category;
          closePrefs();
          break;
        }
      }
    };
    window.addEventListener("message", onMessage);
    prefs = { frame, overlay, stop: () => window.removeEventListener("message", onMessage) };
    prefsToFrame = toFrame;
  };

  const persistState = () => {
    if (!persist) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // The quota is full, which does not matter in a dev tool.
    }
  };

  const setTheme = (next: UiTheme) => {
    theme = next;
    if (persist) localStorage.setItem(THEME_KEY, next);
    send("THEME_CHANGED", next);
    if (prefs) prefsToFrame?.("THEME_CHANGED", next);
  };

  /** A UXP run that never ends. Only this one can be given up on. */
  let stalled: { req: ExecuteRequest; entry: ConsoleEntry; started: number } | null = null;

  const handleExecute = (req: ExecuteRequest) => {
    // As in src/main.ts.
    if (req.origin !== undefined && !agentsAllowed()) {
      send("EXEC_RESULT", {
        requestId: req.requestId,
        engine: req.engine,
        ok: false,
        error: { dataType: "ERROR", response: { name: "Error", message: AGENTS_OFF } },
        logs: [],
        durationMs: 0,
      });
      return;
    }
    // As in src/main.ts, a run during the dictionary's generation is refused and not recorded
    // (CC3-T66).
    if (dictionaryStatus?.state === "generating" || dictionaryStatus?.state === "checking") {
      send("EXEC_RESULT", {
        requestId: req.requestId,
        engine: req.engine,
        ok: false,
        error: {
          dataType: "ERROR",
          response: {
            name: "Error",
            message:
              "The scripting dictionary is being read. Run the command again when it is done.",
          },
        },
        logs: [],
        durationMs: 0,
      });
      return;
    }
    const entry: ConsoleEntry = {
      requestId: req.requestId,
      engine: req.engine,
      input: req.input,
      timestamp: Date.now(),
      ...(req.origin ? { origin: req.origin } : {}),
    };
    state.entries.push(entry);
    // An agent's code stays out of the input history.
    if (!req.origin && state.inputHistory[state.inputHistory.length - 1] !== req.input) {
      state.inputHistory.push(req.input);
    }
    persistState();

    // This exact code acts as a stalled engine, which only Stop waiting ends.
    if (req.engine === "uxp" && req.code.includes("new Promise(() => {})")) {
      stalled = { req, entry, started: Date.now() };
      return;
    }

    const outcome: EvalOutcome = req.resetSession
      ? { ok: true, logs: [], result: { dataType: "STRING", response: "session reset" } }
      : evaluate(req.code, maxDepthOf(state.settings));

    // UXP streams its logs one by one. ExtendScript blocks the host, so its logs arrive together
    // just before the result.
    const streams = req.engine === "uxp";
    outcome.logs.forEach((log, i) => {
      later(
        () => send("EXEC_LOG", { requestId: req.requestId, log }),
        streams ? latencyMs * (i + 1) : latencyMs * outcome.logs.length,
      );
    });
    const path = outcome.ok ? resultPath(req.input) : undefined;
    later(
      () => {
        const result: ExecuteResult = {
          requestId: req.requestId,
          engine: req.engine,
          ok: outcome.ok,
          result: outcome.result,
          error: outcome.error,
          logs: outcome.logs,
          ...(path ? { path } : {}),
          durationMs: latencyMs * (outcome.logs.length + 1) + 3,
          ...(req.engine === "uxp" ? uxpToasts(req.code, outcome) : {}),
        };
        entry.result = result;
        persistState();
        send("EXEC_RESULT", result);
      },
      latencyMs * (outcome.logs.length + 1),
    );
  };

  const shim: UxpHostShim = {
    postMessage({ action, payload }) {
      switch (action) {
        case "PING":
          send("PONG", "Hello from the mock host (browser dev harness)");
          break;
        case "PANEL_READY":
          send("THEME_CHANGED", theme);
          send("SELECTION_CHANGED", "TextFrame");
          send("TELEMETRY_STATE", usage);
          sendAgents();
          if (dictionaryStatus === null) startDictionary();
          else send("DICTIONARY_STATUS", dictionaryStatus);
          break;
        case "DICTIONARY_REQUEST": {
          const action = (payload as { action?: unknown } | null)?.action;
          if (action === "status" && dictionaryStatus !== null)
            send("DICTIONARY_STATUS", dictionaryStatus);
          else if (action === "retry" || action === "regenerate") generateDictionary(false);
          break;
        }
        case "DICTIONARY_DATA_REQUEST":
          fixtureDictionary.then(
            (d) => send("DICTIONARY_DATA", { text: JSON.stringify(d) }),
            () => send("DICTIONARY_DATA", { text: null }),
          );
          break;
        case "RESTORE_STATE":
          send("STATE_RESTORED", state);
          break;
        case "EXECUTE":
          handleExecute(payload as ExecuteRequest);
          break;
        case "STOP_WAITING": {
          const requestId = (payload as { requestId?: unknown } | null)?.requestId;
          if (stalled === null || requestId !== stalled.req.requestId) break;
          const { req, entry, started } = stalled;
          stalled = null;
          const result: ExecuteResult = {
            requestId: req.requestId,
            engine: req.engine,
            ok: false,
            abandoned: true,
            error: { dataType: "ERROR", response: { name: "Error", message: ABANDONED_MESSAGE } },
            logs: [],
            durationMs: Date.now() - started,
          };
          entry.result = result;
          persistState();
          send("EXEC_RESULT", result);
          break;
        }
        case "OPEN_PREFERENCES":
          openPrefs();
          break;
        case "OPEN_WEBSITE":
          console.info("[mock-host] OPEN_WEBSITE: the host would open https://www.krommatine.eu/");
          break;
        case "TELEMETRY_ANSWER": {
          const choice = toTelemetryChoice(payload);
          if (!choice || !usage) break;
          usageLog.answers.push(choice);
          applyUsage(choice);
          send("TELEMETRY_STATE", usage);
          break;
        }
        case "TELEMETRY_COUNT": {
          const feature = (payload as { feature?: unknown } | null)?.feature;
          if (typeof feature === "string") usageLog.counts.push(feature);
          break;
        }
        case "TELEMETRY_OPEN": {
          const link = (payload as { link?: unknown } | null)?.link;
          if (typeof link === "string") usageLog.opened.push(link);
          break;
        }
        case "TELEMETRY_NOTICE_SEEN":
          if (usage) usage = { ...usage, notice: null };
          send("TELEMETRY_STATE", usage);
          break;
        case "PERSIST_SETTINGS":
          state.settings = payload as ConsoleState["settings"];
          persistState();
          sendAgents();
          break;
        // With no InDesign behind it, each tool gives a fixed answer or error.
        case "AGENT_CALL": {
          const call = payload as { callId?: unknown; tool?: unknown; args?: unknown } | null;
          const callId = call?.callId;
          if (typeof callId !== "string" || callId === "") break;
          const args = (typeof call?.args === "object" && call.args !== null ? call.args : {}) as {
            property?: unknown;
            offset?: unknown;
            target?: unknown;
            zoom?: unknown;
          };
          const answer = (value: object) =>
            later(() => send("AGENT_ANSWER", { callId, value }), latencyMs);
          const fail = (error: string) =>
            later(() => send("AGENT_ANSWER", { callId, error }), latencyMs);
          if (!agentsAllowed()) {
            fail(AGENTS_OFF);
            break;
          }
          switch (call?.tool) {
            case "get_context":
              answer({
                indesign: { year: 2026, version: "21.6.0.57", locale: "ENGLISH_LOCALE" },
                cc3: {
                  version: "0.0.0-harness",
                  undoPerCommand: state.settings.undoPerCommand,
                  transpileBypass: state.settings.transpileBypass,
                },
                documents: [
                  {
                    specifier: "/document[@id=1]",
                    name: "Untitled-1",
                    active: true,
                    saved: false,
                    modified: true,
                    path: null,
                    pages: 1,
                    hidden: false,
                  },
                ],
                selection: {
                  total: 1,
                  items: [
                    {
                      constructorName: "TextFrame",
                      specifier: "/document[@id=1]//text-frame[@id=231]",
                    },
                  ],
                },
                units: { horizontal: "POINTS", vertical: "POINTS" },
              });
              break;
            case "inspect": {
              const offset = typeof args.offset === "number" ? args.offset : 0;
              const target = { class: "Application", specifier: null };
              answer(
                args.property === "documents"
                  ? {
                      target,
                      total: 1,
                      offset,
                      kind: "items" as const,
                      property: "documents",
                      items: [
                        {
                          index: 0,
                          value: { object: "Document", specifier: "/document[@id=1]" },
                          name: "Untitled-1",
                        },
                      ],
                    }
                  : {
                      target,
                      total: 3,
                      offset,
                      kind: "properties" as const,
                      properties: [
                        { name: "documents", value: { collection: "Documents", length: 1 } },
                        { name: "name", value: "Adobe InDesign" },
                        { name: "version", value: "21.6.0.57" },
                      ],
                    },
              );
              break;
            }
            case "render":
              fail(MOCK_RENDER_ERROR);
              break;
            case "outline":
              fail(MOCK_OUTLINE_ERROR);
              break;
            // As in InDesign, the selection event comes before the answer, so a pending
            // wait_for_selection has to tell that it is the agent's own.
            case "highlight": {
              if (args.target !== MOCK_FRAME) {
                fail(MOCK_NOTHING);
                break;
              }
              send("SELECTION_CHANGED", "TextFrame");
              const zoomed = args.zoom !== false;
              answer({
                document: { name: "Untitled-1", specifier: "/document[@id=1]" },
                target: { constructorName: "TextFrame", specifier: MOCK_FRAME },
                kind: "item",
                selected: true,
                page: "1",
                zoomed,
                zoom: zoomed ? 578 : 100,
              });
              break;
            }
            default:
              fail("unknown agent tool");
          }
          break;
        }
        case "CLEAR_DISPLAY": {
          const { engines } = payload as { engines: ConsoleState["settings"]["engine"][] };
          state.entries = engines ? state.entries.filter((e) => !engines.includes(e.engine)) : [];
          persistState();
          break;
        }
        case "CLEAR_INPUT_HISTORY":
          state.inputHistory = [];
          persistState();
          break;
        // The bridge size probe. The upload goes through JSON because UXP's bridge does
        // the same.
        case "PROBE_REQUEST": {
          const answer = answerProbeRequest(payload);
          if (answer) send("PROBE_PAYLOAD", { ...answer, sentAt: Date.now() });
          break;
        }
        case "PROBE_UPLOAD": {
          const answer = answerProbeUpload(JSON.parse(JSON.stringify(payload)), Date.now());
          if (answer) send("PROBE_RECEIVED", answer);
          break;
        }
      }
    },
  };

  (window as unknown as { uxpHost: UxpHostShim }).uxpHost = shim;

  send("THEME_CHANGED", theme);
  send("SELECTION_CHANGED", "TextFrame");

  if (toolbar) {
    // At the top and folded, so it does not cover the status bar, the tabs or the Inspector's
    // chrome.
    const details = document.createElement("details");
    toolbarEl = details;
    details.style.cssText =
      "position:fixed;top:2px;right:2px;z-index:9999;font:11px system-ui;background:#0008;" +
      "color:#eee;padding:2px 6px;border-radius:6px;backdrop-filter:blur(4px)";
    const label = document.createElement("summary");
    label.textContent = "mock host";
    label.style.cssText = "cursor:pointer;text-align:right";
    const controls = document.createElement("div");
    controls.style.cssText = "display:flex;gap:6px;align-items:center;padding:4px 0";
    const select = document.createElement("select");
    for (const t of ["darkest", "dark", "light", "lightest"] as UiTheme[]) {
      const opt = document.createElement("option");
      opt.value = t;
      opt.textContent = t;
      opt.selected = t === theme;
      select.appendChild(opt);
    }
    select.addEventListener("change", () => setTheme(select.value as UiTheme));
    const reset = document.createElement("button");
    reset.textContent = "reset fixtures";
    reset.addEventListener("click", () => {
      localStorage.removeItem(STORAGE_KEY);
      location.reload();
    });
    const generate = document.createElement("button");
    generate.textContent = "generate dictionary";
    generate.addEventListener("click", () => generateDictionary(false));
    const failGenerate = document.createElement("button");
    failGenerate.textContent = "fail dictionary";
    failGenerate.addEventListener("click", () => generateDictionary(true));
    controls.append(select, reset, generate, failGenerate);
    details.append(label, controls);
    document.body.appendChild(details);
  }
}

export function uninstallMockHost(): void {
  if (!installed) return;
  installed = false;
  closeMockPrefs?.();
  timers.forEach(clearTimeout);
  timers = [];
  toolbarEl?.remove();
  toolbarEl = null;
  delete (window as unknown as { uxpHost?: UxpHostShim }).uxpHost;
}

const localDictionary = import.meta.glob<{ default: Dictionary }>("./local/dictionary.json");

/**
 * The fixture has five classes in full and the rest as stubs. `?dictionary=full` serves the whole
 * dictionary, once `pnpm inspector:fixture --full` has copied it.
 */
async function loadDictionary(): Promise<Dictionary> {
  const full = localDictionary["./local/dictionary.json"];
  if (full && new URLSearchParams(location.search).get("dictionary") === "full")
    return (await full()).default;
  return inspectorFixture as unknown as Dictionary;
}
