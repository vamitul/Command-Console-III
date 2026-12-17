/**
 * messages.ts promises a payload's shape only at compile time. These checks run where a message
 * arrives, so a malformed one is dropped or repaired instead of throwing into InDesign or crashing
 * the page. Check with typeof and Array.isArray, never by catching.
 */
import type {
  AgentToolArgs,
  AgentHelper,
  AgentHelpers,
  AgentOrigin,
  ConsoleEngine,
  Contrast,
  ConsoleFont,
  PrefsCategory,
  InspectorSettings,
  ConsoleEntry,
  ConsoleSettings,
  ConsoleState,
  DictionaryStatusMessage,
  Envelope,
  ExecuteLogEntry,
  ExecuteResult,
  LogLevel,
  PathStep,
  ResultPath,
  SandboxReport,
  ToastId,
  UiTheme,
  UI_to_ID,
} from "./messages";
import { toTelemetryChoice } from "./telemetry-protocol";
import {
  isRenderPath,
  isRenderSize,
  isSandboxArgs,
  MAX_CLIENT_LENGTH,
  MAX_NAME_LENGTH,
  PAGE_MAX,
} from "./agent-link";

/**
 * The last-resort net around a listener: a throw or a rejection is logged under `name`. A failure
 * you can predict gets a check inside the listener.
 */
export function guarded<A extends unknown[]>(
  name: string,
  fn: (...args: A) => unknown,
): (...args: A) => void {
  const warn = (e: unknown) => console.warn(`[cc3] ${name} failed:`, e);
  return (...args: A) => {
    try {
      const out = fn(...args);
      if (isThenable(out)) out.then(undefined, warn);
    } catch (e) {
      warn(e);
    }
  };
}

function isThenable(v: unknown): v is PromiseLike<unknown> {
  return (
    typeof v === "object" && v !== null && typeof (v as { then?: unknown }).then === "function"
  );
}

type Obj = Record<string, unknown>;

export function isObject(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** For a failure of the host or the page. An engine's own error comes in its result. */
export function failedResult(
  requestId: string,
  engine: ConsoleEngine,
  message: string,
  durationMs = 0,
  logs: ExecuteLogEntry[] = [],
): ExecuteResult {
  return {
    requestId,
    engine,
    ok: false,
    error: { dataType: "ERROR", response: { name: "Error", message } },
    logs,
    durationMs,
  };
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const ENGINES: readonly string[] = ["uxp", "extendscript"];
const THEMES: readonly string[] = ["darkest", "dark", "light", "lightest"];
const LEVELS: readonly string[] = ["log", "info", "warn", "error"];

export const isEngine = (v: unknown): v is ConsoleEngine =>
  typeof v === "string" && ENGINES.includes(v);
export const isUiTheme = (v: unknown): v is UiTheme => typeof v === "string" && THEMES.includes(v);

export const isString = (v: unknown): v is string => typeof v === "string";
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const isPositiveInt = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v > 0;

/**
 * At 0 not even a top-level array would show. Each level multiplies an entry's size, so a limit
 * above 20 would protect nothing. Keep `max` under MAX_ENVELOPE_DEPTH.
 */
export const MAX_DEPTH_RANGE = { min: 1, max: 20, default: 4 } as const;

export const isMaxDepth = (v: unknown): v is number =>
  typeof v === "number" &&
  Number.isInteger(v) &&
  v >= MAX_DEPTH_RANGE.min &&
  v <= MAX_DEPTH_RANGE.max;

/** A Record, so that an id added to messages.ts and not here does not compile. */
const TOAST_IDS: Record<ToastId, true> = {
  "uxp-returned-promise": true,
  "uxp-no-session-memory": true,
  "enum-guessed": true,
  "dictionary-stale": true,
  copied: true,
  "copied-incomplete": true,
  "copy-failed": true,
};

export const isToastId = (v: unknown): v is ToastId =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(TOAST_IDS, v);

/** Drops duplicates and unknown ids, such as one a newer build saved. */
export function toToastIds(v: unknown): ToastId[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x, i): x is ToastId => isToastId(x) && v.indexOf(x) === i);
}

/** The labels in Preferences, in its order. */
export const CONSOLE_FONTS: Record<ConsoleFont, string> = {
  "source-code-pro": "Source Code Pro",
  "jetbrains-mono": "JetBrains Mono",
  "fira-code": "Fira Code",
};
export const DEFAULT_CONSOLE_FONT: ConsoleFont = "source-code-pro";

export const isConsoleFont = (v: unknown): v is ConsoleFont =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(CONSOLE_FONTS, v);

export const maxDepthOf = (settings: unknown): number =>
  isObject(settings) && isMaxDepth(settings.maxDepth) ? settings.maxDepth : MAX_DEPTH_RANGE.default;

export function executeRequestProblem(v: unknown): string | null {
  if (!isObject(v)) return "not an object";
  if (!isString(v.requestId) || v.requestId === "") return "no requestId";
  if (!isEngine(v.engine)) return `unknown engine ${JSON.stringify(v.engine)}`;
  if (!isString(v.code)) return "code is not a string";
  if (!isString(v.input)) return "input is not a string";
  if (v.resetSession !== undefined && typeof v.resetSession !== "boolean") {
    return "resetSession is not a boolean";
  }
  if (v.origin !== undefined && !isAgentOrigin(v.origin)) return "malformed origin";
  if (v.sandbox !== undefined) {
    if (v.origin === undefined) return "a sandbox without an agent origin";
    if (!isSandboxArgs(v.sandbox)) return "malformed sandbox";
  }
  return null;
}

export function isAgentOrigin(v: unknown): v is AgentOrigin {
  if (!isObject(v) || v.kind !== "agent" || !isString(v.client)) return false;
  if (v.sandbox !== undefined && v.sandbox !== true) return false;
  const n = Array.from(v.client).length;
  return n > 0 && n <= MAX_CLIENT_LENGTH;
}

/**
 * A call with an id must be answered even when it is refused: the page's queue waits for it. Null
 * means there is no one to answer.
 */
export function agentCallId(v: unknown): string | null {
  return isObject(v) && isString(v.callId) && v.callId !== "" ? v.callId : null;
}

export function isAgentInspectArgs(v: unknown): v is AgentToolArgs["inspect"] {
  if (!isObject(v)) return false;
  const name = (x: unknown) =>
    x === undefined || (isString(x) && x !== "" && x.length <= MAX_NAME_LENGTH);
  const nat = (x: unknown) => x === undefined || (Number.isSafeInteger(x) && (x as number) >= 0);
  const limit = (x: unknown) =>
    x === undefined || (nat(x) && (x as number) >= 1 && (x as number) <= PAGE_MAX);
  return name(v.target) && name(v.property) && nat(v.offset) && limit(v.limit);
}

/** Checks `path` again after the helper, because InDesign writes there. */
export function isAgentRenderArgs(v: unknown): v is AgentToolArgs["render"] {
  if (!isObject(v)) return false;
  return (
    isRenderPath(v.path) &&
    (v.document === undefined ||
      (isString(v.document) && v.document !== "" && v.document.length <= MAX_NAME_LENGTH)) &&
    (v.page === undefined || (Number.isSafeInteger(v.page) && (v.page as number) >= 1)) &&
    (v.spread === undefined || typeof v.spread === "boolean") &&
    (v.size === undefined || isRenderSize(v.size))
  );
}

export function isAgentHighlightArgs(v: unknown): v is AgentToolArgs["highlight"] {
  if (!isObject(v)) return false;
  return (
    isString(v.target) &&
    v.target !== "" &&
    v.target.length <= MAX_NAME_LENGTH &&
    (v.zoom === undefined || typeof v.zoom === "boolean")
  );
}

export function isAgentOutlineArgs(v: unknown): v is AgentToolArgs["outline"] {
  if (!isObject(v)) return false;
  return (
    (v.document === undefined ||
      (isString(v.document) && v.document !== "" && v.document.length <= MAX_NAME_LENGTH)) &&
    (v.limit === undefined ||
      (Number.isSafeInteger(v.limit) &&
        (v.limit as number) >= 1 &&
        (v.limit as number) <= PAGE_MAX))
  );
}

/** 0 means none. A bad value counts as none: it must not refuse the command. */
export function helperEndLineOf(v: unknown): number {
  if (!isObject(v) || !isString(v.code) || !isPositiveInt(v.helperEndLine)) return 0;
  return v.helperEndLine <= v.code.split("\n").length ? v.helperEndLine : 0;
}

export function requestIdOf(v: unknown): string | null {
  return isObject(v) && isString(v.requestId) && v.requestId !== "" ? v.requestId : null;
}

export const agentsAllowed = (settings: unknown): boolean =>
  isObject(settings) && settings.allowAgents === true;

export const isContrast = (v: unknown): v is Contrast => v === "normal" || v === "high";

/** In px. */
export const INSPECTOR_FONT_RANGE = { min: 8, max: 24, default: 12 } as const;

export const DEFAULT_INSPECTOR_SETTINGS: InspectorSettings = {
  fontSize: INSPECTOR_FONT_RANGE.default,
  density: "compact",
  memberOrder: "az",
  help: "line",
  advancedSearch: true,
  enumCodes: true,
  fullSignature: true,
};

const INSPECTOR_CHOICES = {
  density: ["compact", "comfortable"],
  memberOrder: ["az", "declared"],
  help: ["none", "line", "full"],
} as const;
const INSPECTOR_SWITCHES = ["advancedSearch", "enumCodes", "fullSignature"] as const;

const isInspectorFontSize = (v: unknown): v is number =>
  isFiniteNumber(v) &&
  Number.isInteger(v) &&
  v >= INSPECTOR_FONT_RANGE.min &&
  v <= INSPECTOR_FONT_RANGE.max;

export function inspectorSettingsProblem(v: unknown): string | null {
  if (!isObject(v)) return "not an object";
  if (!isInspectorFontSize(v.fontSize)) {
    return `fontSize is not an integer ${INSPECTOR_FONT_RANGE.min}..${INSPECTOR_FONT_RANGE.max}`;
  }
  for (const [key, allowed] of Object.entries(INSPECTOR_CHOICES)) {
    if (!(allowed as readonly unknown[]).includes(v[key])) {
      return `${key} is not ${allowed.join(" | ")}`;
    }
  }
  for (const key of INSPECTOR_SWITCHES) {
    if (typeof v[key] !== "boolean") return `${key} is not a boolean`;
  }
  return null;
}

/** A bad field falls back to its default; the others are kept. */
export function toInspectorSettings(v: unknown): InspectorSettings {
  const d = DEFAULT_INSPECTOR_SETTINGS;
  if (!isObject(v)) return { ...d };
  const pick = <K extends keyof typeof INSPECTOR_CHOICES>(key: K): InspectorSettings[K] =>
    ((INSPECTOR_CHOICES[key] as readonly unknown[]).includes(v[key])
      ? v[key]
      : d[key]) as InspectorSettings[K];
  const flag = (key: (typeof INSPECTOR_SWITCHES)[number]) =>
    typeof v[key] === "boolean" ? v[key] : d[key];
  return {
    fontSize: isInspectorFontSize(v.fontSize) ? v.fontSize : d.fontSize,
    density: pick("density"),
    memberOrder: pick("memberOrder"),
    help: pick("help"),
    advancedSearch: flag("advancedSearch"),
    enumCodes: flag("enumCodes"),
    fullSignature: flag("fullSignature"),
  };
}

/**
 * settingsProblem refuses bad settings, mergeSettings repairs them; both read this table, and so
 * does DEFAULT_SETTINGS.
 */
interface SettingRow {
  key: keyof ConsoleSettings;
  /** settingsProblem refuses settings without it. Only for a setting every build has written. */
  required?: true;
  /** undefined: left out of DEFAULT_SETTINGS. */
  default: unknown;
  valid: (x: unknown) => boolean;
  problem: (x: unknown) => string;
  /** For a nested or moved setting. Without it, a bad value becomes the default. */
  repair?: (x: unknown, v: Obj, fallback: unknown) => unknown;
}

const row = <K extends keyof ConsoleSettings>(
  key: K,
  spec: Omit<SettingRow, "key" | "default"> & { default: ConsoleSettings[K] },
): SettingRow => ({ key, ...spec });

const isBool = (x: unknown) => typeof x === "boolean";

const DEFAULT_CAP = 10_000;

const SETTINGS_TABLE: readonly SettingRow[] = [
  row("engine", {
    required: true,
    default: "extendscript",
    valid: isEngine,
    problem: (x) => `unknown engine ${JSON.stringify(x)}`,
  }),
  row("fontSize", {
    required: true,
    default: 14,
    valid: (x) => isFiniteNumber(x) && x > 0,
    problem: () => "fontSize is not a positive number",
  }),
  row("initScripts", {
    required: true,
    default: { uxp: "", extendscript: "" },
    valid: (x) => isObject(x) && isString(x.uxp) && isString(x.extendscript),
    problem: () => "initScripts is not { uxp, extendscript } strings",
    // A bad init script falls back alone: the other one is kept.
    repair: (x, _v, fallback) => {
      const init = isObject(x) ? x : {};
      const d = fallback as ConsoleSettings["initScripts"];
      return {
        uxp: isString(init.uxp) ? init.uxp : d.uxp,
        extendscript: isString(init.extendscript) ? init.extendscript : d.extendscript,
      };
    },
  }),
  row("undoPerCommand", {
    required: true,
    default: false,
    valid: isBool,
    problem: () => "undoPerCommand is not a boolean",
  }),
  row("transpileBypass", {
    required: true,
    default: false,
    valid: isBool,
    problem: () => "transpileBypass is not a boolean",
  }),
  row("displayFilter", {
    default: "extendscript",
    valid: (x) => x === "all" || isEngine(x),
    problem: () => "displayFilter is not all | uxp | extendscript",
  }),
  row("maxEntries", {
    default: DEFAULT_CAP,
    valid: isPositiveInt,
    problem: () => "maxEntries is not a positive integer",
  }),
  row("maxHistory", {
    default: DEFAULT_CAP,
    valid: isPositiveInt,
    problem: () => "maxHistory is not a positive integer",
  }),
  row("maxDepth", {
    default: MAX_DEPTH_RANGE.default,
    valid: isMaxDepth,
    problem: () => `maxDepth is not an integer ${MAX_DEPTH_RANGE.min}..${MAX_DEPTH_RANGE.max}`,
  }),
  row("hiddenToasts", {
    default: [],
    valid: (x) => Array.isArray(x) && x.every(isString),
    problem: () => "hiddenToasts is not a list of strings",
    // Unknown ids from a newer build are dropped, the known ones kept.
    repair: (x, _v, fallback) => (Array.isArray(x) ? toToastIds(x) : fallback),
  }),
  row("consoleFont", {
    default: DEFAULT_CONSOLE_FONT,
    valid: isConsoleFont,
    problem: (x) => `unknown consoleFont ${JSON.stringify(x)}`,
  }),
  row("ligatures", {
    default: false,
    valid: isBool,
    problem: () => "ligatures is not a boolean",
  }),
  row("contrast", {
    default: undefined,
    valid: isContrast,
    problem: () => "contrast is not normal | high",
    // Older settings hold it as `inspector.contrast`.
    repair: (x, v, fallback) =>
      isContrast(x)
        ? x
        : isObject(v.inspector) && isContrast(v.inspector.contrast)
          ? v.inspector.contrast
          : fallback,
  }),
  row("inspector", {
    default: undefined,
    valid: (x) => inspectorSettingsProblem(x) === null,
    problem: (x) => `inspector: ${inspectorSettingsProblem(x)}`,
    repair: (x, _v, fallback) => (isObject(x) ? toInspectorSettings(x) : fallback),
  }),
  row("allowAgents", {
    default: undefined,
    valid: isBool,
    problem: () => "allowAgents is not a boolean",
  }),
  row("restoreDock", {
    default: undefined,
    valid: isBool,
    problem: () => "restoreDock is not a boolean",
  }),
];

export const DEFAULT_SETTINGS = Object.fromEntries(
  SETTINGS_TABLE.filter((r) => r.default !== undefined).map((r) => [r.key, r.default]),
) as unknown as ConsoleSettings;

export function settingsProblem(v: unknown): string | null {
  if (!isObject(v)) return "not an object";
  for (const r of SETTINGS_TABLE) {
    const x = v[r.key];
    if (x === undefined ? r.required : !r.valid(x)) return r.problem(x);
  }
  return null;
}

/** A bad field falls back to its default; the others are kept. */
export function mergeSettings(defaults: ConsoleSettings, v: unknown): ConsoleSettings {
  if (!isObject(v)) return defaults;
  const merged: Record<string, unknown> = {};
  for (const r of SETTINGS_TABLE) {
    const x = v[r.key];
    const fallback = defaults[r.key];
    merged[r.key] = r.repair ? r.repair(x, v, fallback) : r.valid(x) ? x : fallback;
  }
  return merged as unknown as ConsoleSettings;
}

export function isConsoleSettings(v: unknown): v is ConsoleSettings {
  return settingsProblem(v) === null;
}

const PREFS_CATEGORIES: readonly string[] = [
  "general",
  "memory",
  "inspector",
  "extendscript",
  "uxp",
  "agents",
  "usage",
];
export const isPrefsCategory = (v: unknown): v is PrefsCategory =>
  typeof v === "string" && PREFS_CATEGORIES.includes(v);

/**
 * A malformed usage-data choice refuses the commit: consent is never guessed. A bad
 * category does not: it only picks the page the dialog reopens on.
 */
export function prefsCommitProblem(v: unknown): string | null {
  if (!isObject(v)) return "not an object";
  if (v.telemetry !== undefined && toTelemetryChoice(v.telemetry) === null)
    return "malformed usage-data choice";
  return settingsProblem(v.settings);
}

export function prefsFileRequestProblem(v: unknown, kind: "load" | "save"): string | null {
  if (!isObject(v)) return "not an object";
  if (!isEngine(v.engine)) return `unknown engine ${JSON.stringify(v.engine)}`;
  if (kind === "save" && typeof v.text !== "string") return "no text to save";
  return null;
}

/** A missing or bad list must clear nothing, not everything. */
export function isClearDisplay(v: unknown): v is { engines: ConsoleEngine[] } {
  return isObject(v) && Array.isArray(v.engines) && v.engines.every(isEngine);
}

const DICTIONARY_ACTIONS: readonly string[] = ["status", "retry", "regenerate"];
export function isDictionaryRequest(v: unknown): v is UI_to_ID["DICTIONARY_REQUEST"] {
  return isObject(v) && typeof v.action === "string" && DICTIONARY_ACTIONS.includes(v.action);
}

/** The engines stop at maxDepth, so anything deeper than this is malformed. */
const MAX_ENVELOPE_DEPTH = 64;

type Kind = Envelope["dataType"];

const isReflInfoShape = (r: unknown) =>
  isObject(r) &&
  isString(r.name) &&
  isString(r.type) &&
  isString(r.dataType) &&
  isObject(r.members);

const NODE_CHECK: Record<Kind, (r: unknown, v: Record<string, unknown>) => boolean> = {
  STRING: isString,
  REGEXP: isString,
  UNDEFINED: isString,
  NULL: isString,
  DATE: isString,
  ENUM: isString,
  NATIVE: isString,
  COLLECTION: isString,
  NTD: isString,
  UKN: isString,
  BIGINT: isString,
  SYMBOL: isString,
  FILE: isString,
  FOLDER: isString,
  XML: isString,
  UNITVALUE: isString,
  PROMISE: isString,
  // NaN and Infinity travel by name; an older engine sent them as null.
  NUMBER: (r) =>
    typeof r === "number" || r === null || r === "NaN" || r === "Infinity" || r === "-Infinity",
  BOOLEAN: (r) => typeof r === "boolean",
  FUNCTION: (r, v) =>
    isObject(r) &&
    isString(r.name) &&
    (r.source === undefined || isString(r.source)) &&
    (v.polyfill === undefined || v.polyfill === true),
  ERROR: (r) =>
    isObject(r) &&
    isString(r.name) &&
    isString(r.message) &&
    (r.line === undefined || typeof r.line === "number") &&
    (r.stack === undefined || isString(r.stack)),
  INSTANCE: (r) =>
    isObject(r) && isString(r.className) && (r.text === undefined || isString(r.text)),
  ARRAY: (r) => Array.isArray(r),
  SET: (r, v) => Array.isArray(r) && (v.polyfill === undefined || v.polyfill === true),
  MAP: (r, v) =>
    Array.isArray(r) &&
    r.every((p) => Array.isArray(p) && p.length === 2) &&
    (v.polyfill === undefined || v.polyfill === true),
  OBJECT: (r, v) =>
    isObject(r) &&
    (v.className === undefined || isString(v.className)) &&
    (v.polyfill === undefined || v.polyfill === true),
  REFLECTION: (r) => isObject(r) && isString(r.name) && isObject(r.members),
  REFLINFO: isReflInfoShape,
};

function childrenOf(v: Envelope): unknown[] {
  switch (v.dataType) {
    case "ARRAY":
    case "SET":
      return v.response;
    case "MAP":
      return v.response.flat();
    case "OBJECT":
      return Object.values(v.response);
    case "REFLECTION":
    case "REFLINFO":
      return Object.values(v.response.members);
    default:
      return [];
  }
}

/** Checks `v` alone, not its children. */
export function isEnvelopeNode(v: unknown): v is Envelope {
  if (
    !isObject(v) ||
    !isString(v.dataType) ||
    !Object.prototype.hasOwnProperty.call(NODE_CHECK, v.dataType)
  )
    return false;
  return NODE_CHECK[v.dataType as Kind](v.response, v);
}

export function isEnvelope(v: unknown, depth = 0): v is Envelope {
  if (depth > MAX_ENVELOPE_DEPTH || !isEnvelopeNode(v)) return false;
  return childrenOf(v).every((x) => isEnvelope(x, depth + 1));
}

const MALFORMED: Envelope = { dataType: "UKN", response: "(malformed value)" };

/** Each malformed node becomes a visible "(malformed value)"; the rest is kept. */
export function sanitizeEnvelope(v: unknown, depth = 0): Envelope {
  if (isEnvelope(v, depth)) return v;
  if (depth > MAX_ENVELOPE_DEPTH || !isEnvelopeNode(v)) return MALFORMED;
  const clean = (x: unknown) => sanitizeEnvelope(x, depth + 1);
  const cleanRecord = (r: Record<string, unknown>) => {
    const out: Record<string, Envelope> = {};
    for (const [k, x] of Object.entries(r)) out[k] = clean(x);
    return out;
  };
  switch (v.dataType) {
    case "ARRAY":
      return { dataType: "ARRAY", response: v.response.map(clean) };
    case "SET":
      return { ...v, response: v.response.map(clean) };
    case "MAP":
      return { ...v, response: v.response.map(([k, x]) => [clean(k), clean(x)]) };
    case "OBJECT":
      return { ...v, response: cleanRecord(v.response) };
    case "REFLECTION":
    case "REFLINFO":
      return {
        ...v,
        response: { ...v.response, members: cleanRecord(v.response.members) },
      } as Envelope;
    default:
      return MALFORMED;
  }
}

export function toLogEntry(v: unknown): ExecuteLogEntry | null {
  if (!isObject(v) || !Array.isArray(v.parts)) return null;
  const level = (isString(v.level) && LEVELS.includes(v.level) ? v.level : "log") as LogLevel;
  return { level, parts: v.parts.map((p) => sanitizeEnvelope(p)) };
}

/** Longer than any real access path; a longer one is dropped whole. */
export const MAX_PATH_STEPS = 64;

const toPathStep = (v: unknown): PathStep | null => {
  if (!isObject(v)) return null;
  if (v.kind === "index") return { kind: "index" };
  if ((v.kind === "prop" || v.kind === "call") && isString(v.name))
    return { kind: v.kind, name: v.name };
  return null;
};

/** One bad step drops the whole path: part of one would lead to another property. */
export function toResultPath(v: unknown): ResultPath | undefined {
  if (!isObject(v) || !Array.isArray(v.steps)) return undefined;
  if (v.steps.length === 0 || v.steps.length > MAX_PATH_STEPS) return undefined;
  if (v.root !== undefined && !isString(v.root)) return undefined;
  const steps = v.steps.map(toPathStep);
  if (steps.some((s) => s === null)) return undefined;
  const out: ResultPath = { steps: steps as PathStep[] };
  if (v.root !== undefined) out.root = v.root as string;
  return out;
}

/** Bad fields are repaired. Null only without a requestId. */
export function toExecuteResult(v: unknown): ExecuteResult | null {
  if (!isObject(v) || !isString(v.requestId)) return null;
  const logs = Array.isArray(v.logs)
    ? v.logs.map(toLogEntry).filter((l): l is ExecuteLogEntry => l !== null)
    : [];
  const out: ExecuteResult = {
    requestId: v.requestId,
    engine: isEngine(v.engine) ? v.engine : "extendscript",
    ok: v.ok === true,
    logs,
    durationMs: isFiniteNumber(v.durationMs) ? v.durationMs : 0,
  };
  if (v.result !== undefined) out.result = sanitizeEnvelope(v.result);
  if (v.error !== undefined) out.error = sanitizeEnvelope(v.error);
  const path = toResultPath(v.path);
  if (path) out.path = path;
  const toasts = toToastIds(v.toasts);
  if (toasts.length > 0) out.toasts = toasts;
  // Not checked: the host built it from checked data, and it goes to the agent, not to the display
  // (CC3-T102).
  if (isObject(v.sandbox)) out.sandbox = v.sandbox as unknown as SandboxReport;
  // Only a failed result has these two.
  if (v.abandoned === true && !out.ok) out.abandoned = true;
  if (typeof v.documentChanged === "boolean" && !out.ok) out.documentChanged = v.documentChanged;
  return out;
}

export function toExecLog(v: unknown): { requestId: string; log: ExecuteLogEntry } | null {
  if (!isObject(v) || !isString(v.requestId)) return null;
  const log = toLogEntry(v.log);
  return log ? { requestId: v.requestId, log } : null;
}

const isCount = (v: unknown): v is number => isFiniteNumber(v) && Number.isInteger(v) && v >= 0;

export function toDictionaryStatus(v: unknown): DictionaryStatusMessage | null {
  if (!isObject(v)) return null;
  switch (v.state) {
    case "checking":
      return { state: "checking" };
    case "generating":
      return isCount(v.done) && isCount(v.total) && v.done <= v.total
        ? { state: "generating", done: v.done, total: v.total }
        : null;
    case "ready":
      return (v.url === null || isString(v.url)) &&
        isString(v.appVersion) &&
        isString(v.domName) &&
        isString(v.domTime) &&
        isString(v.classListHash) &&
        isCount(v.classes) &&
        typeof v.stale === "boolean"
        ? {
            state: "ready",
            url: v.url,
            appVersion: v.appVersion,
            domName: v.domName,
            domTime: v.domTime,
            classListHash: v.classListHash,
            classes: v.classes,
            stale: v.stale,
          }
        : null;
    case "failed":
      return isString(v.message) ? { state: "failed", message: v.message } : null;
    default:
      return null;
  }
}

/** Null: there is no dictionary. Undefined: the payload is malformed. */
export function toDictionaryText(v: unknown): string | null | undefined {
  if (!isObject(v)) return undefined;
  return v.text === null || isString(v.text) ? v.text : undefined;
}

export function toConsoleEntry(v: unknown): ConsoleEntry | null {
  if (!isObject(v) || !isString(v.requestId) || !isEngine(v.engine) || !isString(v.input)) {
    return null;
  }
  const entry: ConsoleEntry = {
    requestId: v.requestId,
    engine: v.engine,
    input: v.input,
    timestamp: isFiniteNumber(v.timestamp) ? v.timestamp : 0,
  };
  const result = v.result === undefined ? null : toExecuteResult(v.result);
  if (result) entry.result = result;
  if (isAgentOrigin(v.origin))
    entry.origin = {
      kind: "agent",
      client: v.origin.client,
      ...(v.origin.sandbox === true ? { sandbox: true } : {}),
    };
  return entry;
}

/** Bad entries and history items are dropped. */
export function toConsoleState(v: unknown, defaults: ConsoleSettings): ConsoleState | null {
  if (!isObject(v)) return null;
  return {
    entries: Array.isArray(v.entries)
      ? v.entries.map(toConsoleEntry).filter((e): e is ConsoleEntry => e !== null)
      : [],
    inputHistory: Array.isArray(v.inputHistory) ? v.inputHistory.filter(isString) : [],
    settings: mergeSettings(defaults, v.settings),
  };
}

const toAgentHelper = (v: unknown): AgentHelper | null =>
  isObject(v) &&
  isString(v.helperId) &&
  v.helperId !== "" &&
  isPositiveInt(v.port) &&
  v.port < 65536 &&
  isString(v.token) &&
  isString(v.client)
    ? { helperId: v.helperId, port: v.port, token: v.token, client: v.client }
    : null;

/** A bad helper is dropped alone; a bad `panel` drops everything. */
export function toAgentHelpers(v: unknown): AgentHelpers | null {
  if (!isObject(v) || !Array.isArray(v.helpers)) return null;
  const p = v.panel;
  if (
    !isObject(p) ||
    !isPositiveInt(p.year) ||
    !isString(p.appVersion) ||
    !isPositiveInt(p.major) ||
    !isString(p.cc3Version)
  )
    return null;
  const seen = new Set<string>();
  const helpers: AgentHelper[] = [];
  for (const h of v.helpers.map(toAgentHelper)) {
    if (h === null || seen.has(h.helperId)) continue;
    seen.add(h.helperId);
    helpers.push(h);
  }
  return {
    panel: { year: p.year, appVersion: p.appVersion, major: p.major, cc3Version: p.cc3Version },
    helpers,
  };
}

/**
 * Null when it names no call. The host has already checked the value's shape. When
 * `error` is undefined, the caller words the message.
 */
export function toAgentAnswer(
  v: unknown,
): { callId: string; value: object } | { callId: string; error: string | undefined } | null {
  const callId = agentCallId(v);
  if (callId === null) return null;
  const o = v as Record<string, unknown>;
  if (isObject(o.value)) return { callId, value: o.value };
  return { callId, error: isString(o.error) ? o.error : undefined };
}
