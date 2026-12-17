/**
 * The host<->webview message protocol. Add a new message here first, then register its receiver on
 * the side that gets it.
 */
import type { TelemetryChoice, TelemetryLink, TelemetryView } from "./telemetry-protocol";
import type { PanelInfo, SandboxArgs } from "./agent-link";

export type UiTheme = "darkest" | "dark" | "light" | "lightest";

export type ConsoleEngine = "uxp" | "extendscript";

/**
 * A value serialized inside the engine. `response` is a primitive for leaf kinds and nested
 * Envelopes for ARRAY and OBJECT.
 */
export type Envelope =
  | { dataType: "STRING"; response: string }
  /** A non-finite number travels as its name: JSON has no NaN or Infinity. */
  | { dataType: "NUMBER"; response: number | "NaN" | "Infinity" | "-Infinity" }
  | { dataType: "BOOLEAN"; response: boolean }
  /** UXP: the digits, without the `n` (JSON cannot carry a BigInt). */
  | { dataType: "BIGINT"; response: string }
  /** UXP: `Symbol(description)`. */
  | { dataType: "SYMBOL"; response: string }
  | { dataType: "REGEXP"; response: string }
  | { dataType: "UNDEFINED"; response: "undefined" }
  | { dataType: "NULL"; response: "null" }
  | { dataType: "ARRAY"; response: Envelope[] }
  | {
      dataType: "OBJECT";
      response: Record<string, Envelope>;
      /** Set when it is not a plain Object. */
      className?: string;
      /** ES: made by the console's polyfill (the `JSON` object), not the engine. */
      polyfill?: true;
    }
  /** A Map (UXP's, or the ES polyfill shim): its entries as [key, value] pairs, in order. */
  | { dataType: "MAP"; response: [Envelope, Envelope][]; polyfill?: true }
  /** A Set (UXP's, or the ES polyfill shim): its values, in order. */
  | { dataType: "SET"; response: Envelope[]; polyfill?: true }
  /** An instance of a class with no fields to show (`Socket`, `Dictionary`; UXP: no own keys and
   * no prototype getters); `text` is its string form when that says more than `[object Class]`. */
  | { dataType: "INSTANCE"; response: { className: string; text?: string } }
  /** UXP: a Promise. Its state cannot be read synchronously, so only the kind travels. */
  | { dataType: "PROMISE"; response: "Promise" }
  /** ES: a File; response is its platform path (`fsName`). */
  | { dataType: "FILE"; response: string }
  /** ES: a Folder; response is its platform path (`fsName`). */
  | { dataType: "FOLDER"; response: string }
  /** ES: an E4X XML or XMLList value; response is `toXMLString()`. */
  | { dataType: "XML"; response: string }
  /** ES: a UnitValue, as `"12 mm"`. */
  | { dataType: "UNITVALUE"; response: string }
  /**
   * ES: `obj.reflect`. Each member is read on its own; empty text and null members are
   * left out.
   */
  | { dataType: "REFLECTION"; response: { name: string; members: Record<string, Envelope> } }
  /**
   * ES: one property, method or argument. Only a method has `arguments` among its members
   * (CC3-F46).
   */
  | {
      dataType: "REFLINFO";
      response: { name: string; type: string; dataType: string; members: Record<string, Envelope> };
    }
  | {
      dataType: "FUNCTION";
      response: { name: string; source?: string };
      /** ES: one of the console's polyfills (`[].map`, `Map`), not the engine's own. */
      polyfill?: true;
    }
  | { dataType: "DATE"; response: string }
  | { dataType: "ENUM"; response: string }
  | {
      dataType: "ERROR";
      response: {
        name: string;
        message: string;
        /** Line in the user's typed code, not in the engine script. */
        line?: number;
        stack?: string;
      };
    }
  /** A native InDesign DOM object; response is its class name. */
  | { dataType: "NATIVE"; response: string }
  /** A native collection; response is "ClassName (length)". */
  | { dataType: "COLLECTION"; response: string }
  /** Nested deeper than `maxDepth`. */
  | { dataType: "NTD"; response: "NESTING TOO DEEP" }
  /** Unknown/unclassifiable value, stringified. */
  | { dataType: "UKN"; response: string };

export type LogLevel = "log" | "info" | "warn" | "error";

/**
 * "Don't show again" stores the id, so a new message needs a new id. The host sends only
 * the first two. `copy-failed` cannot be hidden.
 */
export type ToastId =
  | "uxp-returned-promise"
  | "uxp-no-session-memory"
  | "enum-guessed"
  | "dictionary-stale"
  | "copied"
  | "copied-incomplete"
  | "copy-failed";

/** Each is bundled in `webview-ui/fonts/`, with an `@font-face` in index.css. */
export type ConsoleFont = "source-code-pro" | "jetbrains-mono" | "fira-code";

export interface ExecuteLogEntry {
  level: LogLevel;
  parts: Envelope[];
}

/** An AI agent ran the entry, through the MCP helper. `client` comes from cleanClient. */
export interface AgentOrigin {
  kind: "agent";
  client: string;
  sandbox?: true;
}

export interface ExecuteRequest {
  requestId: string;
  engine: ConsoleEngine;
  /**
   * ExtendScript is already transpiled, unless bypassed. The init script is not in it: the host adds
   * that, and corrects the line numbers for it.
   */
  code: string;
  /** As typed, before the transpile: what the history keeps. */
  input: string;
  /** `:reset`: rebuild the ExtendScript session, `$M` included. No effect on UXP. */
  resetSession?: boolean;
  /**
   * The last line of `code` (1-based) taken by Babel's helpers. An error up to there is not on a
   * line the user typed, so it is reported without one.
   */
  helperEndLine?: number;
  /**
   * Set for an agent's run: refused while Allow agents is off, kept out of the input history, and
   * always one undo step.
   */
  origin?: AgentOrigin;
  /** Run on a hidden copy of the document. Only with an origin. */
  sandbox?: SandboxArgs;
}

/** `.name` or `["name"]`, `[i]`, or a method call. */
export type PathStep =
  | { kind: "prop"; name: string }
  | { kind: "index" }
  | { kind: "call"; name: string };

/**
 * How the expression reached its result, as in `doc.pages[0].side`. An enum value does not say which
 * enum it belongs to: the UI finds out from this path and the dictionary.
 */
export interface ResultPath {
  /** The identifier it starts with. Absent when it starts with a call or a literal. */
  root?: string;
  steps: PathStep[];
}

export interface ExecuteResult {
  requestId: string;
  engine: ConsoleEngine;
  ok: boolean;
  result?: Envelope;
  path?: ResultPath;
  error?: Envelope;
  logs: ExecuteLogEntry[];
  durationMs: number;
  /** Shown when the result arrives, never on restore. */
  toasts?: ToastId[];
  /** Absent when the copy could not be made; `ok` is then false. */
  sandbox?: SandboxReport;
  abandoned?: true;
  /**
   * For a failed agent run outside the sandbox: whether it had already changed an open document
   * (CC3-T134). Absent when unknown.
   */
  documentChanged?: boolean;
}

/**
 * The copy has no window, so `app.activeDocument` is still the user's document and a
 * script can change it by mistake. `original` reports that; the change is undone if it is the newest
 * undo step.
 */
export interface SandboxReport {
  /**
   * `modified` is read before the copy is made: copying a never-saved document marks it modified
   * (CC3-F104).
   */
  document: { name: string; specifier: string | null; modified: boolean };
  /** Absent when the close step did not answer. */
  original?: {
    changed: boolean;
    undone: boolean;
    /** The run closed it. */
    closed: boolean;
    modified: boolean | null;
  };
  cleanedUp: boolean;
  cleanupError?: string;
  render?: AgentRender;
  renderError?: string;
}

export interface ConsoleEntry {
  requestId: string;
  engine: ConsoleEngine;
  /** As typed, before the transpile. */
  input: string;
  result?: ExecuteResult;
  timestamp: number;
  /** Absent: the user ran it. */
  origin?: AgentOrigin;
}

export interface ConsoleSettings {
  engine: ConsoleEngine;
  fontSize: number;
  /** Run before every command. */
  initScripts: Record<ConsoleEngine, string>;
  undoPerCommand: boolean;
  transpileBypass: boolean;
  /**
   * Whose entries are shown; it never changes which engine runs. When it equals the active engine,
   * it follows engine switches. Absent: the active engine.
   */
  displayFilter?: "all" | ConsoleEngine;
  /** Beyond a cap the oldest are dropped, by the host and by the page. */
  maxEntries: number;
  maxHistory: number;
  /** Levels of arrays and objects shown, an integer in MAX_DEPTH_RANGE. */
  maxDepth: number;
  hiddenToasts: ToastId[];
  consoleFont: ConsoleFont;
  ligatures: boolean;
  /**
   * "high" brings text to 4.5:1 and field edges and separators to 3:1. Absent: normal.
   */
  contrast?: Contrast;
  /** Absent: the defaults. */
  inspector?: InspectorSettings;
  /** Absent: off. */
  allowAgents?: boolean;
  /** At launch, dock the panel again if it was docked at the last quit. Absent: on. */
  restoreDock?: boolean;
}

export type Contrast = "normal" | "high";

export interface InspectorSettings {
  /** In px, within INSPECTOR_FONT_RANGE. */
  fontSize: number;
  density: "compact" | "comfortable";
  /** For a class's members; enum values always stay as declared. */
  memberOrder: "az" | "declared";
  /** `none`: hidden until opened. `line`: the first sentence. */
  help: "none" | "line" | "full";
  /** Allows `type:` and `help:` queries in the jump field. */
  advancedSearch: boolean;
  /** An enum value's four-character code beside its number. */
  enumCodes: boolean;
  /** Methods as `Type name(arg:Type, [optional:Type])`. */
  fullSignature: boolean;
}

export type PrefsCategory =
  | "general"
  | "memory"
  | "inspector"
  | "extendscript"
  | "uxp"
  | "agents"
  | "usage";

export interface ConsoleState {
  entries: ConsoleEntry[];
  inputHistory: string[];
  settings: ConsoleSettings;
}

/**
 * For measuring the bridge; it never touches the console state. "string" is `size`
 * characters (types/probe.ts), "entries" a ConsoleEntry[] of at least `size` characters of JSON.
 */
export type ProbeShape = "string" | "entries";

export interface ProbeRequest {
  probeId: string;
  shape: ProbeShape;
  size: number;
}

export interface ProbePayload {
  probeId: string;
  ok: boolean;
  problem?: string;
  shape?: ProbeShape;
  data?: string | ConsoleEntry[];
  /** Characters in `data`, or in its JSON for "entries". */
  length?: number;
  /** "entries" only: FNV-1a of the JSON. A "string" is checked character by character. */
  checksum?: number;
  buildMs?: number;
  sentAt?: number;
}

export interface ProbeUpload {
  probeId: string;
  shape: ProbeShape;
  size: number;
  data: string | ConsoleEntry[];
  /** Required for "entries", as ProbePayload.checksum. */
  checksum?: number;
}

export interface ProbeReceived {
  probeId: string;
  ok: boolean;
  problem?: string;
  length?: number;
  /** Taken once the transport has parsed the message. */
  receivedAt: number;
  verifyMs: number;
}

/**
 * While `generating`, the host refuses console commands. A null `url` means there is no cache file
 * to fetch: the page asks with DICTIONARY_DATA_REQUEST instead.
 */
export type DictionaryStatusMessage =
  | { state: "checking" }
  | { state: "generating"; done: number; total: number }
  | {
      state: "ready";
      url: string | null;
      appVersion: string;
      domName: string;
      domTime: string;
      classListHash: string;
      classes: number;
      /** Generated from another InDesign or DOM: the page offers an update. */
      stale: boolean;
    }
  | { state: "failed"; message: string };

export interface AgentHelper {
  helperId: string;
  port: number;
  token: string;
  client: string;
}

/** `helpers` is empty while Allow agents is off. */
export interface AgentHelpers {
  panel: PanelInfo;
  helpers: AgentHelper[];
}

export interface AgentContext {
  indesign: { year: number | null; version: string; locale: string | null };
  cc3: { version: string; undoPerCommand: boolean; transpileBypass: boolean };
  documents: {
    specifier: string | null;
    name: string;
    active: boolean;
    saved: boolean;
    modified: boolean;
    /** Null while unsaved. */
    path: string | null;
    pages: number | null;
    /** A sandbox copy that a failed run left open, without a window. */
    hidden: boolean;
  }[];
  /** `items` holds at most AGENT_SELECTION_MAX readable ones; `total` counts all. */
  selection: { total: number; items: { constructorName: string; specifier: string }[] };
  /** Null with no document. */
  units: { horizontal: string; vertical: string } | null;
}

/** A non-finite number is sent by name. `error` when reading the value threw. */
export type InspectValue =
  | string
  | number
  | boolean
  | null
  | { enum: string; value: number }
  | { object: string; specifier: string | null }
  | { collection: string; length: number }
  | { array: number; items: InspectValue[] }
  | { text: string; class?: string }
  | { error: string };

/**
 * One page of the target's properties, or of one property's items; `total` counts all.
 */
export type AgentInspection = {
  target: { class: string; specifier: string | null };
  total: number;
  offset: number;
} & (
  | { kind: "properties"; properties: { name: string; value: InspectValue }[] }
  | {
      kind: "items";
      property: string;
      items: { index: number; value: InspectValue; name?: string }[];
    }
);

/** Sizes in points; `resolution` in pixels per inch. */
export interface AgentRender {
  document: { name: string; specifier: string | null };
  page: { name: string; position: number; count: number };
  /** Page names, when the whole spread was exported. */
  spread?: string[];
  width: number;
  height: number;
  resolution: number;
}

/** `items` holds the first `limit`; `total` counts all. */
export interface OutlineList<T> {
  total: number;
  items: T[];
}

/** `names` holds the first `limit`; `total` counts all. */
export interface OutlineStyles {
  total: number;
  names: string[];
  /** Group paths ("Running/Sub", "" at the root), parallel to `names`. */
  groups: string[];
}

/** Lengths in points. */
export interface AgentOutline {
  document: {
    name: string;
    specifier: string | null;
    path: string | null;
    saved: boolean;
    modified: boolean;
    width: number;
    height: number;
    facingPages: boolean;
  };
  limit: number;
  pages: OutlineList<{ name: string; position: number; master: string | null; items: number }>;
  masters: OutlineList<{ name: string; pages: number }>;
  stories: OutlineList<{
    specifier: string | null;
    characters: number;
    paragraphs: number;
    frames: number;
    overset: boolean;
    /** Paragraphs with local formatting. */
    overrides: number;
    styles: string[];
    /** The first 80 characters. */
    text: string;
  }>;
  styles: {
    paragraph: OutlineStyles;
    character: OutlineStyles;
    object: OutlineStyles;
    table: OutlineStyles;
    cell: OutlineStyles;
  };
  overrides: { paragraphs: number; stories: number };
  layers: OutlineList<{ name: string; visible: boolean; locked: boolean; items: number }>;
  links: OutlineList<{ name: string; status: string; page: string | null; path: string }> & {
    byStatus: Record<string, number>;
  };
  /** The engine's time. */
  ms: number;
}

export interface AgentHighlight {
  document: { name: string; specifier: string | null };
  target: { constructorName: string; specifier: string };
  kind: "item" | "text" | "page" | "spread" | "document";
  selected: boolean;
  /** Why it was not selected: "locked" or "not selectable". */
  reason?: string;
  /** Null on the pasteboard and for overset text. */
  page: string | null;
  zoomed: boolean;
  /** The window's zoom afterwards, in percent. */
  zoom: number | null;
}

/** The tools the host answers. Without `document`, the active one. */
export interface AgentToolArgs {
  get_context: Record<string, never>;
  inspect: { target?: string; property?: string; offset?: number; limit?: number };
  render: {
    /** Chosen by the helper, which reads the file back. */
    path: string;
    document?: string;
    page?: number;
    spread?: boolean;
    size?: number;
  };
  /** Zooms the window to the target unless `zoom` is false. */
  highlight: { target: string; zoom?: boolean };
  outline: { document?: string; limit?: number };
}

export type AgentTool = keyof AgentToolArgs;

export type AgentHostCall = {
  [T in AgentTool]: { callId: string; tool: T; args: AgentToolArgs[T] };
}[AgentTool];

export interface ID_to_UI {
  THEME_CHANGED: UiTheme;
  SELECTION_CHANGED: string | null;
  PONG: string;
  EXEC_RESULT: ExecuteResult;
  /**
   * Live for UXP. For ExtendScript they all arrive just before EXEC_RESULT. The `logs` of
   * EXEC_RESULT replace them.
   */
  EXEC_LOG: { requestId: string; log: ExecuteLogEntry };
  STATE_RESTORED: ConsoleState;
  /** Answers PREFS_READY, to the Preferences dialog's own webview. */
  PREFS_INIT: {
    settings: ConsoleSettings;
    category: PrefsCategory;
    /** Null before the first check. */
    dictionary: DictionaryStatusMessage | null;
    /** Null when this build does not report usage. */
    telemetry: TelemetryView | null;
    /** The Usage data page's draft, when the dialog reopens after a regeneration. */
    telemetryDraft?: TelemetryChoice;
  };
  /**
   * Answers PREFS_LOAD_INIT and PREFS_SAVE_INIT when the file picker closes. `text` is the loaded
   * file, `notice` what failed; a save or a cancel has neither.
   */
  PREFS_FILE_DONE: { engine: ConsoleEngine; text?: string; notice?: string };
  /**
   * The stored settings, after the dialog's OK. If a cap was lowered, the panel trims its
   * lists and says so.
   */
  SETTINGS_CHANGED: ConsoleSettings;
  PROBE_PAYLOAD: ProbePayload;
  PROBE_RECEIVED: ProbeReceived;
  PROBE_INIT_FOLDER_SET: { folder: string | null };
  /** Sent at each change, and to answer DICTIONARY_REQUEST. */
  DICTIONARY_STATUS: DictionaryStatusMessage;
  /** A `Dictionary` (types/dictionary.ts) as JSON text; null when there is none. */
  DICTIONARY_DATA: { text: string | null };
  /**
   * Answers PANEL_READY, then sent at every change. `ask` shows the first-run form. Null
   * when this build does not report usage.
   */
  TELEMETRY_STATE: TelemetryView | null;
  /** Sent on PANEL_READY and whenever the list or Allow agents changes. */
  AGENT_HELPERS: AgentHelpers;
  AGENT_ANSWER: { callId: string; value: object } | { callId: string; error: string };
}

export interface UI_to_ID {
  PING: undefined;
  EXECUTE: ExecuteRequest;
  /**
   * Give up on the UXP run in flight; any other id is ignored. Its EXEC_RESULT comes at once, with
   * `abandoned` set.
   */
  STOP_WAITING: { requestId: string };
  RESTORE_STATE: undefined;
  /**
   * The panel can now receive. The host sends THEME_CHANGED and SELECTION_CHANGED again: the first
   * ones, at loadstop, come too early.
   */
  PANEL_READY: undefined;
  PERSIST_SETTINGS: ConsoleSettings;
  /** Clears these engines' entries from the display and the stored history. */
  CLEAR_DISPLAY: { engines: ConsoleEngine[] };
  /** The stored copy too. */
  CLEAR_INPUT_HISTORY: undefined;
  /** Ignored while the dialog is open. */
  OPEN_PREFERENCES: undefined;
  /** The host holds the URL, so the page cannot open another one. */
  OPEN_WEBSITE: undefined;
  /** Dialog -> host: its receivers are registered; send PREFS_INIT. */
  PREFS_READY: undefined;
  /** Dialog -> host: OK. The host validates the settings before storing them. */
  PREFS_COMMIT: {
    settings: ConsoleSettings;
    category: PrefsCategory;
    /** Set when it was changed. */
    telemetry?: TelemetryChoice;
  };
  /** Dialog -> host: pick a file to load; PREFS_FILE_DONE answers. Nothing is stored. */
  PREFS_LOAD_INIT: { engine: ConsoleEngine };
  /** Dialog -> host: save `text` to a file; answered with PREFS_FILE_DONE. */
  PREFS_SAVE_INIT: { engine: ConsoleEngine; text: string };
  /**
   * Dialog -> host: close the dialog, regenerate the dictionary, and open the dialog again with
   * `settings` as the draft. Nothing is stored.
   */
  PREFS_REGENERATE: {
    settings: ConsoleSettings;
    category: PrefsCategory;
    /** Set when it was changed; it comes back with the dialog. */
    telemetry?: TelemetryChoice;
  };
  /** Dialog -> host: Cancel or Esc. Only the category is remembered. */
  PREFS_CANCEL: { category: PrefsCategory };
  PROBE_REQUEST: ProbeRequest;
  PROBE_UPLOAD: ProbeUpload;
  /** Probe builds only: keep the init files in this folder; null for the data folder. */
  PROBE_INIT_FOLDER: { folder: string | null };
  /**
   * `status` asks for DICTIONARY_STATUS, `retry` checks again after a failure, `regenerate`
   * rebuilds even a current cache. Generation starts by itself at panel load.
   */
  DICTIONARY_REQUEST: { action: "status" | "retry" | "regenerate" };
  /** When the page could not fetch the cache file. */
  DICTIONARY_DATA_REQUEST: undefined;
  TELEMETRY_ANSWER: TelemetryChoice;
  /** One more use of a feature. Counted only with consent. */
  TELEMETRY_COUNT: { feature: string };
  /** Opens one of the host's fixed pages. */
  TELEMETRY_OPEN: { link: TelemetryLink };
  TELEMETRY_NOTICE_SEEN: undefined;
  /** Refused while Allow agents is off. Answered by the AGENT_ANSWER with its `callId`. */
  AGENT_CALL: AgentHostCall;
}
