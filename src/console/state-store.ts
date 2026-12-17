import fs from "fs";
import {
  DEFAULT_SETTINGS,
  failedResult,
  isEngine,
  isObject,
  mergeSettings,
} from "../../types/guards";
import type {
  ConsoleEngine,
  ConsoleEntry,
  ConsoleSettings,
  ConsoleState,
  ExecuteResult,
} from "../../types/messages";
import { getDataFolder, inFolder } from "./data-folder";
// Bundled into the host: a first start writes them as the init files.
import SAMPLE_INIT_JSX from "../../samples/init.jsx?raw";
import SAMPLE_INIT_IDJS from "../../samples/init.idjs?raw";

/**
 * The console's files, in CC3's data folder: `settings.json`, an init script per engine
 * (CC3-T190) and the history, `console.jsonl`.
 *
 * The history is a log, so that saving a command is one short append. Each line is one
 * JSON record: `{"e": entry}`, `{"h": input}`, `{"r": result}` (joins its entry by requestId) or
 * `{"compacted": n}`, which ends a full rewrite. A log without that mark is not whole.
 */

/** The state file from before CC3-T70: read when the newer files are missing, never changed. */
const LEGACY_URL = "plugin-data:/console-state.json";
/** UXP's own folder, which always exists: used when the data folder cannot be found. */
export const FALLBACK_FOLDER = "plugin-data:";
const FILE_NAMES = {
  log: "console.jsonl",
  logCopy: "console.jsonl.tmp",
  /** The history from before CC3-T184: moved into the log, then deleted. */
  console: "console.json",
  settings: "settings.json",
  initExtendscript: "init.jsx",
  initUxp: "init.idjs",
  /** An init script from settings.json that differs from the init file already there. */
  initExtendscriptKept: "init-from-settings.jsx",
  initUxpKept: "init-from-settings.idjs",
} as const;

const INIT_FILES: Record<ConsoleEngine, { file: StateFile; kept: StateFile; sample: string }> = {
  extendscript: {
    file: "initExtendscript",
    kept: "initExtendscriptKept",
    sample: SAMPLE_INIT_JSX,
  },
  uxp: { file: "initUxp", kept: "initUxpKept", sample: SAMPLE_INIT_IDJS },
};
const ENGINES = Object.keys(INIT_FILES) as ConsoleEngine[];
/** The log is compacted once its dead lines outnumber the live ones by this many. */
const COMPACT_SLACK = 1_000;

export const defaultSettings = DEFAULT_SETTINGS;

function defaultState(): ConsoleState {
  return {
    entries: [],
    inputHistory: [],
    settings: {
      ...defaultSettings,
      initScripts: { ...defaultSettings.initScripts },
      hiddenToasts: [],
    },
  };
}

export type StateFile = keyof typeof FILE_NAMES;

export interface StateIO {
  read(file: StateFile): string | null;
  /** True for an unreadable file too: an init file that is there is never replaced. */
  exists(file: StateFile): boolean;
  write(file: StateFile, data: string): void;
  append(file: StateFile, data: string): void;
  /** Async, errors only logged: UXP's unlinkSync throws. */
  remove(file: StateFile): void;
  readLegacy(): string | null;
}

/** The part of UXP's `fs` used here. Its `mkdir` is async only. */
export interface FileSystem {
  readFileSync(path: string, options: { encoding: string }): string | ArrayBuffer;
  writeFileSync(path: string, data: string, options: { encoding: string; flag?: string }): unknown;
  unlink(path: string): Promise<unknown>;
  lstatSync(path: string): { isDirectory(): boolean };
  mkdir(path: string, options: { recursive: boolean }): Promise<unknown>;
}

const isDirectory = (fsys: FileSystem, path: string) => {
  try {
    return fsys.lstatSync(path).isDirectory();
  } catch {
    return false; // a missing path throws, as a bare number
  }
};

/**
 * UXP has no `mkdirSync`: until the folder is there, writes wait in a queue, in order.
 * Reads do not wait; a missing file reads as null.
 */
export function createFileIO(fsys: FileSystem, folder: string): StateIO {
  const isScheme = folder.endsWith(":");
  const pathOf = (file: StateFile) =>
    isScheme ? `${folder}/${FILE_NAMES[file]}` : inFolder(folder, FILE_NAMES[file]);
  const readText = (path: string): string | null => {
    try {
      const text = fsys.readFileSync(path, { encoding: "utf-8" });
      return typeof text === "string" ? text : null;
    } catch {
      return null;
    }
  };
  const writeNow = (file: StateFile, data: string, flag = "w") => {
    try {
      fsys.writeFileSync(pathOf(file), data, { encoding: "utf-8", flag });
    } catch (e) {
      // A failed write must not stop the command: the state is still in memory.
      console.warn(`[cc3] Could not write ${pathOf(file)}:`, e);
    }
  };

  let folderReady = isScheme || isDirectory(fsys, folder);
  let queue: Promise<void> | null = null;
  const makeFolder = async () => {
    try {
      await fsys.mkdir(folder, { recursive: true });
    } catch {
      // Another panel may have made it first; checked below.
    }
    folderReady = isDirectory(fsys, folder);
    if (!folderReady) console.warn(`[cc3] Could not create the data folder ${folder}`);
  };
  const enqueue = (task: () => void | Promise<void>) => {
    const link = queue === null ? (async () => task())() : queue.then(task);
    queue = link;
    void link.then(() => {
      if (queue === link) queue = null;
    });
  };
  const writeOrQueue = (file: StateFile, data: string, flag: string) => {
    if (folderReady && queue === null) return writeNow(file, data, flag);
    enqueue(async () => {
      if (!folderReady) await makeFolder();
      writeNow(file, data, flag);
    });
  };
  // Made now, not at the first write: a command must be on disk before it runs.
  if (!folderReady) enqueue(makeFolder);

  return {
    read: (file) => readText(pathOf(file)),
    exists: (file) => {
      try {
        fsys.lstatSync(pathOf(file));
        return true;
      } catch {
        return false; // a missing path throws
      }
    },
    readLegacy: () => readText(LEGACY_URL),
    write: (file, data) => writeOrQueue(file, data, "w"),
    append: (file, data) => writeOrQueue(file, data, "a"),
    remove(file) {
      void (async () => {
        try {
          await fsys.unlink(pathOf(file));
        } catch (e) {
          console.warn(`[cc3] Could not delete ${pathOf(file)}:`, e);
        }
      })();
    },
  };
}

function trimOldest<T>(arr: T[], max: number): void {
  if (arr.length > max) arr.splice(0, arr.length - max);
}

const parseJson = (raw: string | null): unknown => {
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** A bad field gets its default: a cap of 0 would drop every entry. */
function loadSettings(parsed: unknown): ConsoleSettings {
  return mergeSettings(defaultState().settings, parsed);
}

const isStoredEntry = (v: unknown): v is ConsoleEntry =>
  isObject(v) &&
  typeof v.requestId === "string" &&
  isEngine(v.engine) &&
  typeof v.input === "string";

/** For an entry loaded without a result: it would show as running for ever. */
export const INTERRUPTED_MESSAGE =
  "No result was saved: InDesign quit or crashed while this command ran, or before its result was written.";

function interruptedResult(entry: ConsoleEntry): ExecuteResult {
  return failedResult(entry.requestId, entry.engine, INTERRUPTED_MESSAGE);
}

type ConsoleLists = Pick<ConsoleState, "entries" | "inputHistory">;

/** From `console.json` or the one-file state. Bad items are dropped. */
function loadConsole(parsed: unknown): ConsoleLists {
  const stored = isObject(parsed) ? parsed : {};
  const entries = Array.isArray(stored.entries) ? stored.entries.filter(isStoredEntry) : [];
  return {
    entries,
    inputHistory: Array.isArray(stored.inputHistory)
      ? stored.inputHistory.filter((h): h is string => typeof h === "string")
      : [],
  };
}

interface LogRead extends ConsoleLists {
  complete: boolean;
  /** Non-empty lines, bad ones included. */
  lines: number;
  /** False when the last line is torn: the next append must start a new line. */
  endsClean: boolean;
}

/** A torn or corrupt line is skipped. */
function readLog(raw: string): LogRead {
  const entries: ConsoleEntry[] = [];
  const byId = new Map<string, ConsoleEntry>();
  const inputHistory: string[] = [];
  let complete = false;
  let lines = 0;
  for (const line of raw.split("\n")) {
    if (line === "") continue;
    lines++;
    const record = parseJson(line);
    if (!isObject(record)) continue;
    if (isStoredEntry(record.e)) {
      entries.push(record.e);
      byId.set(record.e.requestId, record.e);
    } else if (typeof record.h === "string") inputHistory.push(record.h);
    else if (isObject(record.r) && typeof record.r.requestId === "string") {
      const entry = byId.get(record.r.requestId);
      if (entry) entry.result = record.r as unknown as ExecuteResult;
    } else if (typeof record.compacted === "number") complete = true;
  }
  return { entries, inputHistory, complete, lines, endsClean: raw === "" || raw.endsWith("\n") };
}

interface Loaded {
  state: ConsoleState;
  /** Null when the log is missing or not whole, and must be rewritten. */
  log: LogRead | null;
  /** `console.json` can be deleted once the rewritten log reads back whole. */
  oldFile: boolean;
  settingsSource: unknown;
  firstStart: boolean;
  settingsFromLegacy: boolean;
}

/**
 * Settings and history load separately, so one bad file never costs the other. The history comes
 * from the first of these that is usable: the log if whole, its copy if whole (a crash cut a
 * compaction short), `console.json`, what is left of the log or of its copy, the one-file state.
 */
function loadState(io: StateIO): Loaded {
  const settingsRaw = io.read("settings");
  let legacyRead = false;
  let legacyValue: Record<string, unknown> | null = null;
  const legacy = () => {
    if (!legacyRead) {
      legacyRead = true;
      const parsed = parseJson(io.readLegacy());
      legacyValue = isObject(parsed) ? parsed : null;
    }
    return legacyValue;
  };

  const logRaw = io.read("log");
  const log = logRaw === null ? null : readLog(logRaw);
  let lists: ConsoleLists;
  let oldFile = false;
  if (log?.complete) lists = log;
  else {
    const copyRaw = io.read("logCopy");
    const copy = copyRaw === null ? null : readLog(copyRaw);
    const old = parseJson(io.read("console"));
    oldFile = isObject(old);
    if (copy?.complete) lists = copy;
    else if (isObject(old)) lists = loadConsole(old);
    else if (log !== null) lists = log;
    else if (copy !== null && copy.lines > 0) lists = copy;
    else lists = loadConsole(legacy());
  }

  const settingsFromLegacy = settingsRaw === null && legacy() !== null;
  const settingsSource = settingsFromLegacy ? legacy()!.settings : parseJson(settingsRaw);
  const state: ConsoleState = { ...lists, settings: loadSettings(settingsSource) };
  // Nothing runs during the load, so a missing result will never come.
  for (const entry of state.entries)
    if (entry.result === undefined) entry.result = interruptedResult(entry);
  trimOldest(state.entries, state.settings.maxEntries);
  trimOldest(state.inputHistory, state.settings.maxHistory);
  return {
    state,
    log: log?.complete ? log : null,
    oldFile,
    settingsSource: settingsSource ?? null,
    firstStart: settingsRaw === null && !settingsFromLegacy,
    settingsFromLegacy,
  };
}

export interface StateStore {
  getState(): ConsoleState;
  getSettings(): ConsoleSettings;
  /** Ignores `initScripts`: only setInitScript writes those. */
  updateSettings(next: ConsoleSettings): void;
  /** Read from the file each time, as another editor may have changed it. */
  getInitScript(engine: ConsoleEngine): string;
  readInitScripts(): ConsoleSettings["initScripts"];
  /** If the file does not read back the same, settings.json keeps the script. */
  setInitScript(engine: ConsoleEngine, text: string): void;
  /** `inHistory`: add the input to the input history too, unless it repeats the last one. */
  recordEntry(entry: ConsoleEntry, inHistory?: boolean): void;
  recordResult(result: ExecuteResult): void;
  clearEntries(engines?: ConsoleEngine[]): void;
  clearHistory(): void;
}

function writeChecked(io: StateIO, file: StateFile, text: string): boolean {
  io.write(file, text);
  return io.read(file) === text;
}

/**
 * Moves the init scripts out of settings.json into their files. A script leaves
 * settings.json only once its file reads back the same; until then it is in `pending`. An init file
 * already there is never replaced: a different script goes beside it, in `init-from-settings.*`.
 *
 * A missing file gets the sample, unless the settings exist without `initScripts`: the move was
 * done earlier, so the user deleted the file.
 */
function moveInitScripts(
  io: StateIO,
  source: unknown,
  firstStart: boolean,
): { pending: Partial<Record<ConsoleEngine, string>>; wrote: boolean } {
  let wrote = false;
  const write = (file: StateFile, text: string) => {
    wrote = true;
    return writeChecked(io, file, text);
  };
  const stored = isObject(source) && isObject(source.initScripts) ? source.initScripts : null;
  const pending: Partial<Record<ConsoleEngine, string>> = {};
  for (const engine of ENGINES) {
    const { file, kept, sample } = INIT_FILES[engine];
    const raw = stored?.[engine];
    const script = typeof raw === "string" ? raw : "";
    let keep: string | undefined;
    if (io.exists(file)) {
      const text = io.read(file);
      if (script === "" || script === text) keep = undefined;
      else if (text === null) keep = script; // unreadable, so it cannot be compared
      else if (io.exists(kept) && io.read(kept) !== script) keep = script;
      else keep = write(kept, script) ? undefined : script;
      if (keep !== undefined) console.warn(`[cc3] Kept the ${engine} init script in settings.json`);
    } else if (script !== "") keep = write(file, script) ? undefined : script;
    else if (stored !== null || firstStart) keep = write(file, sample) ? undefined : "";
    if (keep !== undefined) pending[engine] = keep;
  }
  return { pending, wrote };
}

/** `initIO`: where the init files are after the load; panel tests use a scratch folder. */
export function createStateStore(io: StateIO, initIO: () => StateIO = () => io): StateStore {
  const { state, log, oldFile, settingsSource, firstStart, settingsFromLegacy } = loadState(io);
  const moved = moveInitScripts(io, settingsSource, firstStart);
  /** What settings.json still holds; "" stands for a sample that could not be written. */
  const pending = moved.pending;
  /** Engines whose last save failed: `pending` is used, not the file. */
  const unsaved = new Set<ConsoleEngine>();
  const writeSettings = () => {
    const { initScripts: _files, ...rest } = state.settings;
    const data = Object.keys(pending).length > 0 ? { ...rest, initScripts: pending } : rest;
    io.write("settings", JSON.stringify(data));
  };
  const getInitScript = (engine: ConsoleEngine): string => {
    const { file } = INIT_FILES[engine];
    let text: string;
    const files = initIO();
    if (unsaved.has(engine)) text = pending[engine] ?? "";
    else text = files.read(file) ?? (files.exists(file) ? "" : (pending[engine] ?? ""));
    state.settings.initScripts = { ...state.settings.initScripts, [engine]: text };
    return text;
  };
  for (const engine of ENGINES) getInitScript(engine);
  // After a first start too: without a settings.json, a deleted init file would come back as the
  // sample at the next start.
  const hadScripts = isObject(settingsSource) && "initScripts" in settingsSource;
  if (settingsFromLegacy || hadScripts || (firstStart && moved.wrote)) writeSettings();
  let lineCount = log?.lines ?? 0;
  let needsBreak = log !== null && !log.endsClean;

  const maxEntries = () => state.settings.maxEntries;
  const maxHistory = () => state.settings.maxHistory;

  /**
   * In this order a crash at any point leaves the log or its copy whole: UXP has no sync rename
   * (CC3-F139).
   */
  const compact = () => {
    const lines = state.entries.map((e) => JSON.stringify({ e }));
    for (const h of state.inputHistory) lines.push(JSON.stringify({ h }));
    lines.push(JSON.stringify({ compacted: lines.length }));
    const text = lines.join("\n") + "\n";
    io.write("logCopy", text);
    io.write("log", text);
    io.write("logCopy", "");
    lineCount = lines.length;
    needsBreak = false;
  };

  const append = (records: object[]) => {
    const text = records.map((r) => JSON.stringify(r) + "\n").join("");
    io.append("log", needsBreak ? "\n" + text : text);
    needsBreak = false;
    lineCount += records.length;
    const live = state.entries.length * 2 + state.inputHistory.length;
    if (lineCount > 2 * live + COMPACT_SLACK) compact();
  };

  if (log === null) {
    compact();
    const back = io.read("log");
    const check = back === null ? null : readLog(back);
    if (
      oldFile &&
      check?.complete &&
      check.entries.length === state.entries.length &&
      check.inputHistory.length === state.inputHistory.length
    )
      io.remove("console");
  } else if (lineCount > 2 * (state.entries.length * 2 + state.inputHistory.length) + COMPACT_SLACK)
    compact();

  return {
    getState: () => state,
    getSettings: () => state.settings,
    getInitScript,
    readInitScripts: () => ({
      extendscript: getInitScript("extendscript"),
      uxp: getInitScript("uxp"),
    }),
    setInitScript(engine, text) {
      const before = JSON.stringify(pending);
      if (writeChecked(initIO(), INIT_FILES[engine].file, text)) {
        delete pending[engine];
        unsaved.delete(engine);
      } else {
        pending[engine] = text;
        unsaved.add(engine);
        console.warn(`[cc3] Could not save the ${engine} init file: kept in settings.json`);
      }
      state.settings.initScripts = { ...state.settings.initScripts, [engine]: text };
      if (JSON.stringify(pending) !== before) writeSettings();
    },
    updateSettings(next) {
      // The page's copy of the init scripts may be older than the files.
      state.settings = mergeSettings(DEFAULT_SETTINGS, {
        ...next,
        initScripts: state.settings.initScripts,
      });
      writeSettings();
      const before = state.entries.length + state.inputHistory.length;
      trimOldest(state.entries, maxEntries());
      trimOldest(state.inputHistory, maxHistory());
      if (state.entries.length + state.inputHistory.length !== before) compact();
    },
    recordEntry(entry, inHistory = false) {
      // On disk before the command runs, so that a crash during it keeps it.
      state.entries.push(entry);
      trimOldest(state.entries, maxEntries());
      const records: object[] = [{ e: entry }];
      const last = state.inputHistory[state.inputHistory.length - 1];
      if (inHistory && last !== entry.input) {
        state.inputHistory.push(entry.input);
        trimOldest(state.inputHistory, maxHistory());
        records.push({ h: entry.input });
      }
      append(records);
    },
    recordResult(result) {
      const entry = state.entries.find((e) => e.requestId === result.requestId);
      // Cleared or trimmed while the command ran.
      if (!entry) return;
      entry.result = result;
      append([{ r: result }]);
    },
    clearEntries(engines) {
      state.entries = engines ? state.entries.filter((e) => !engines.includes(e.engine)) : [];
      compact();
    },
    clearHistory() {
      state.inputHistory = [];
      compact();
    },
  };
}

let instance: StateStore | null = null;
let initFolderIO: StateIO | null = null;

/** Probe builds only. */
export function useInitFolder(folder: string | null) {
  initFolderIO = folder === null ? null : createFileIO(fs as unknown as FileSystem, folder);
}

/** For launch, when the panel may never open: does not create the store. */
export function readStoredSettings(): ConsoleSettings {
  if (instance !== null) return instance.getSettings();
  const io = createFileIO(fs as unknown as FileSystem, getDataFolder() ?? FALLBACK_FOLDER);
  return loadSettings(parseJson(io.read("settings")));
}

export function getStateStore(): StateStore {
  if (instance === null) {
    const folder = getDataFolder();
    if (folder === null) console.warn("[cc3] Keeping the console's data in the plugin's folder");
    const io = createFileIO(fs as unknown as FileSystem, folder ?? FALLBACK_FOLDER);
    instance = createStateStore(io, () => initFolderIO ?? io);
  }
  return instance;
}
