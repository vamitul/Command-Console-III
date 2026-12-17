import { app, ScriptLanguage, UndoModes } from "indesign";
import { storage } from "uxp";
import fs from "fs";
import type { ConsoleEngine, Envelope, ExecuteLogEntry } from "../../types/messages";
import { parseCommand, topLevelAwaits } from "./awaits";
import { echoLastValue } from "./last-value";
import { usesSessionMemory } from "./session-memory";
import { isMaxDepth, isPositiveInt, MAX_DEPTH_RANGE } from "../../types/guards";
import { createLineReader, type BridgeMessage } from "./bridge-protocol";
import { encodeArg } from "./script-args";
import { RunAbandonedError } from "./abandoned";
import { ES_ENGINE } from "./preludes/es-prelude";
import { UXP_ENGINE } from "./preludes/uxp-prelude";
import { DICT_ENGINE } from "./preludes/dict-engine";
import { INSPECT_ENGINE } from "./preludes/inspect-engine";
import { RENDER_ENGINE } from "./preludes/render-engine";
import { HIGHLIGHT_ENGINE } from "./preludes/highlight-engine";
import { SANDBOX_ENGINE } from "./preludes/sandbox-engine";
import { OUTLINE_ENGINE } from "./preludes/outline-engine";

export interface RunScriptOptions {
  /** One undo step for the whole run. */
  undoPerCommand?: boolean;
  undoName?: string;
  onLog?: (entry: ExecuteLogEntry) => void;
  /** ES: rebuild the persistent session (engine definitions, `$M`) first. */
  resetSession?: boolean;
  maxDepth?: number;
  /** ES: the last line of `code` holding Babel's helpers. */
  helperEndLine?: number;
  /** The hidden copy's id, given to the code as `sandboxDocument`. */
  sandboxId?: number;
}

export interface ScriptOutcome {
  ok: boolean;
  result?: Envelope;
  error?: Envelope;
  /** Toast ids, unchecked. */
  toasts?: unknown;
}

export type RunScript = (
  payload: { init: string; code: string },
  engine: ConsoleEngine,
  opts?: RunScriptOptions,
) => Promise<ScriptOutcome>;

/**
 * A script's `plugin-temp:` is not the plugin's, so it gets the native path. Writing there needs
 * `localFileSystem: "fullAccess"` in the manifest.
 */
let bridgeBase: string | null = null;
async function getBridgeBase(): Promise<string> {
  if (bridgeBase === null) {
    const entry = await storage.localFileSystem.createEntryWithUrl("plugin-temp:/cc3-bridge.txt", {
      type: storage.types.file,
      overwrite: true,
    });
    bridgeBase = entry.nativePath;
    sweepBridgeFiles(bridgeBase);
  }
  return bridgeBase;
}

/**
 * Each run has its own bridge file, because an abandoned script may still write to its one
 * (CC3-T112). The load time keeps the names apart across panel reloads.
 */
const BRIDGE_SESSION = Date.now().toString(36);
let bridgeCount = 0;
const nextBridgePath = (base: string) =>
  base.replace(/\.txt$/, `-${BRIDGE_SESSION}-${++bridgeCount}.txt`);
const BRIDGE_FILE = /^cc3-bridge(-[0-9a-z]+-\d+)?\.txt$/;

/** Not `unlinkSync`: it fails in InDesign 2025. The next load removes what is left. */
function removeBridgeFile(path: string) {
  try {
    Promise.resolve((fs as unknown as { unlink?: (p: string) => unknown }).unlink?.(path)).catch(
      () => {},
    );
  } catch {
    // left for the sweep
  }
}

/** Removes the files that earlier loads' abandoned runs left behind. */
function sweepBridgeFiles(base: string) {
  const cut = Math.max(base.lastIndexOf("\\"), base.lastIndexOf("/"));
  if (cut < 0) return;
  const folder = base.slice(0, cut);
  let names: unknown;
  try {
    names = (fs as { readdirSync?: (p: string) => unknown }).readdirSync?.(folder);
  } catch {
    return;
  }
  if (!Array.isArray(names)) return;
  for (const name of names)
    if (typeof name === "string" && BRIDGE_FILE.test(name) && name !== "cc3-bridge.txt")
      removeBridgeFile(base.slice(0, cut + 1) + name);
}

const awaitsArg = (src: string, ast = parseCommand(src)) =>
  topLevelAwaits(src, ast) ? "async" : "sync";

let inFlight = false;
const POLL_MS = 100;

/** Set only while a UXP run is being waited on. */
let waiting: { abandon(): void } | null = null;

/**
 * Stops waiting for the UXP run in flight; the script itself cannot be stopped. False
 * when there is none.
 */
export function abandonRun(): boolean {
  if (waiting === null) return false;
  waiting.abandon();
  return true;
}

export const runScript: RunScript = async ({ init, code }, engine, opts = {}) => {
  const isEs = engine === "extendscript";
  // UXPSCRIPT ignores doScript's undo arguments, so its engine makes the undo step
  // itself, named by args[4]. An empty name means no undo step.
  const undoName = opts.undoPerCommand ? opts.undoName || "Console command" : "";
  const maxDepth = isMaxDepth(opts.maxDepth) ? opts.maxDepth : MAX_DEPTH_RANGE.default;
  const helperEndLine = isPositiveInt(opts.helperEndLine) ? opts.helperEndLine : 0;
  const sandboxId = isPositiveInt(opts.sandboxId) ? opts.sandboxId : 0;
  const ast = isEs ? null : parseCommand(code);
  const done = await runEngineScript(
    {
      source: isEs ? ES_ENGINE : UXP_ENGINE,
      engine,
      // doScript damages an emoji, a lone surrogate and a NUL, so strings are encoded.
      args: (path) => [
        encodeArg(path),
        encodeArg(init),
        encodeArg(isEs ? code : echoLastValue(code, ast)),
        opts.resetSession === true,
        encodeArg(undoName),
        maxDepth,
        helperEndLine,
        // args[7] and args[8], UXP only. Strings, because COM turns a boolean into "FALSE"
        // (CC3-F51).
        ...(isEs ? [] : [awaitsArg(code, ast), awaitsArg(init)]),
        // args[7] for ES, args[9] for UXP; only a sandbox run sends it.
        ...(sandboxId > 0 ? [sandboxId] : []),
      ],
      // Not encoded: the user sees it, and doScript does not damage it here.
      undoName: opts.undoPerCommand ? undoName : undefined,
    },
    opts.onLog,
  );
  // The init script is not checked: it runs again on each call, so a $M it sets is there.
  const toasts =
    !isEs && usesSessionMemory(code, ast)
      ? [...(Array.isArray(done.toasts) ? done.toasts : []), "uxp-no-session-memory"]
      : done.toasts;
  return { ok: done.ok, result: done.result, error: done.error, toasts };
};

/** A data engine's answer. The caller checks `data`. */
export type DictionaryOutcome =
  | { ok: true; data: unknown }
  | {
      ok: false;
      message: string;
      /** A console command is running: ask again later. */
      busy?: true;
    };

export class EngineBusyError extends Error {
  constructor() {
    super("A console command is already running");
    this.name = "EngineBusyError";
  }
}

/** Blocks the host while it runs, so the caller asks for a few classes at a time. */
export function runDictionary(
  mode: "list" | "classes",
  names: readonly string[] = [],
): Promise<DictionaryOutcome> {
  return runDataEngine(
    DICT_ENGINE,
    (path) => [encodeArg(path), encodeArg(mode), encodeArg(names.join("\n"))],
    "The dictionary engine failed",
  );
}

export interface InspectRequest {
  /** Absent: the application. */
  target?: string;
  /** Absent: the target's own properties. */
  property?: string;
  offset: number;
  limit: number;
}

export function runInspect(req: InspectRequest): Promise<DictionaryOutcome> {
  return runDataEngine(
    INSPECT_ENGINE,
    (path) => [
      encodeArg(path),
      encodeArg(req.target ?? ""),
      encodeArg(req.property ?? ""),
      req.offset,
      req.limit,
    ],
    "The inspect engine failed",
  );
}

export interface RenderRequest {
  path: string;
  /** Absent: the active one. */
  document?: string;
  /** 0: the page the document's window shows. */
  page: number;
  spread: boolean;
  size: number;
}

/** Exports a page or spread to a PNG at `path`; changes no document. */
export function runRender(req: RenderRequest): Promise<DictionaryOutcome> {
  return runDataEngine(
    RENDER_ENGINE,
    (path) => [
      encodeArg(path),
      encodeArg(req.path.replace(/\\/g, "/")),
      encodeArg(req.document ?? ""),
      req.page,
      req.spread ? "spread" : "page",
      req.size,
    ],
    "The render engine failed",
  );
}

/** Selects or shows the object `target` names; changes no document. */
export function runHighlight(target: string): Promise<DictionaryOutcome> {
  return runDataEngine(
    HIGHLIGHT_ENGINE,
    (path) => [encodeArg(path), encodeArg(target)],
    "The highlight engine failed",
  );
}

export interface SandboxOpenRequest {
  /** Where the copy is saved. */
  path: string;
  /** Absent: the active one. */
  document?: string;
}

export interface SandboxCloseRequest {
  path: string;
  originalId: number;
  copyId: number;
  /** The user's document's undo steps, and the newest one's name, before the run. */
  undoCount: number;
  undoTop: string;
  /** The run's own undo step. */
  undoName: string;
}

/** Saves the document as a copy at `path` and opens the copy without a window. */
export function runSandboxOpen(req: SandboxOpenRequest): Promise<DictionaryOutcome> {
  return runDataEngine(
    SANDBOX_ENGINE,
    (path) => [
      encodeArg(path),
      encodeArg("open"),
      encodeArg(req.path.replace(/\\/g, "/")),
      encodeArg(req.document ?? ""),
    ],
    "The sandbox engine failed",
  );
}

/**
 * Undoes the run's step if it landed in the user's document, then closes the copy unsaved and
 * deletes its file.
 */
export function runSandboxClose(req: SandboxCloseRequest): Promise<DictionaryOutcome> {
  return runDataEngine(
    SANDBOX_ENGINE,
    (path) => [
      encodeArg(path),
      encodeArg("close"),
      encodeArg(req.path.replace(/\\/g, "/")),
      req.originalId,
      req.copyId,
      req.undoCount,
      encodeArg(req.undoTop),
      encodeArg(req.undoName),
    ],
    "The sandbox engine failed",
  );
}

/** Reads a document's structure, each list cut at `limit`. */
export function runOutline(req: { document?: string; limit: number }): Promise<DictionaryOutcome> {
  return runDataEngine(
    OUTLINE_ENGINE,
    (path) => [encodeArg(path), encodeArg(req.document ?? ""), req.limit],
    "The outline engine failed",
  );
}

async function runDataEngine(
  source: string,
  args: (path: string) => unknown[],
  failed: string,
): Promise<DictionaryOutcome> {
  if (inFlight) return { ok: false, message: new EngineBusyError().message, busy: true };
  const done = await runEngineScript({ source, engine: "extendscript", args });
  if (done.ok) return { ok: true, data: done.data };
  const response = (done.error as { response?: { message?: unknown } } | undefined)?.response;
  const message = typeof response?.message === "string" ? response.message : failed;
  return { ok: false, message };
}

interface EngineCall {
  source: string;
  /**
   * A string, not the ScriptLanguage enum: UXP gives a new enum object on each read, so `===` on
   * it is always false.
   */
  engine: ConsoleEngine;
  /** Receives the bridge file's path, with forward slashes. */
  args: (bridgePath: string) => unknown[];
  /** When set, the run is one undo step with this name. */
  undoName?: string;
}

type DoneLine = Extract<BridgeMessage, { t: "done" }>;

/**
 * Runs one engine script at a time and waits for its done line, which it writes on every path,
 * compile errors included.
 *
 * In UXP, doScript returns while the script is still running, so only the done line ends the wait.
 * There is no timeout: user code may run long, and the user can stop waiting.
 *
 * Keep the engine scripts constant and pass per-call data as args: both engines cache the scripts
 * (CC3-R06).
 */
async function runEngineScript(
  call: EngineCall,
  onLog?: (entry: ExecuteLogEntry) => void,
): Promise<DoneLine> {
  if (inFlight) throw new EngineBusyError();
  inFlight = true;
  let path: string | null = null;
  let abandoned = false;
  try {
    const bridgeFile = nextBridgePath(await getBridgeBase());
    path = bridgeFile;
    fs.writeFileSync(bridgeFile, "", { encoding: "utf-8" });

    const reader = createLineReader();
    let outcome: DoneLine | null = null;
    const drain = () => {
      let content: string;
      try {
        content = fs.readFileSync(bridgeFile, { encoding: "utf-8" }) as string;
      } catch {
        return; // the next poll reads it again
      }
      for (const msg of reader.next(content)) {
        if (msg.t === "log") onLog?.(msg.entry);
        else outcome = msg;
      }
    };

    const isEs = call.engine === "extendscript";
    const language = isEs ? ScriptLanguage.JAVASCRIPT : ScriptLanguage.UXPSCRIPT;
    const args = call.args(bridgeFile.replace(/\\/g, "/"));
    const result: unknown =
      call.undoName !== undefined
        ? app.doScript(call.source, language, args, UndoModes.ENTIRE_SCRIPT, call.undoName)
        : app.doScript(call.source, language, args);

    await new Promise<void>((resolve, reject) => {
      const interval = setInterval(() => {
        drain();
        if (outcome) {
          clearInterval(interval);
          resolve();
        }
      }, POLL_MS);
      // An ExtendScript run has already finished here: there is nothing to abandon.
      if (!isEs)
        waiting = {
          abandon() {
            abandoned = true;
            clearInterval(interval);
            reject(new RunAbandonedError());
          },
        };
      Promise.resolve(result).then(
        () => {
          drain();
          if (outcome) {
            clearInterval(interval);
            resolve();
          } else if (isEs) {
            clearInterval(interval);
            reject(new Error("Script finished without reporting a result over the bridge"));
          }
          // UXP: the script is still running; the interval keeps polling.
        },
        (e: unknown) => {
          clearInterval(interval);
          reject(e instanceof Error ? e : new Error(String(e)));
        },
      );
    });

    if (!outcome) throw new Error("Script produced no outcome"); // unreachable
    return outcome;
  } finally {
    waiting = null;
    inFlight = false;
    // An abandoned script may still write to its file, so the next load removes that one.
    if (path !== null && !abandoned) removeBridgeFile(path);
  }
}
