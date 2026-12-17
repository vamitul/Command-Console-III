import type {
  ConsoleEngine,
  ExecuteLogEntry,
  ExecuteRequest,
  ExecuteResult,
} from "../../types/messages";
import type { RunScript } from "./run-script";
import { resultPath } from "./result-path";
import { RunAbandonedError } from "./abandoned";
import { truncateCodePoints } from "./script-args";
import { errorMessage, failedResult, helperEndLineOf, toToastIds } from "../../types/guards";
import { runSandboxed, type SandboxEngines } from "../agents/sandbox";
import { changedBetween } from "../agents/doc-state";

export interface ExecutorDeps {
  run: RunScript;
  getInitScript(engine: ConsoleEngine): string;
  getUndoPerCommand(): boolean;
  /** Absent: the default depth. */
  getMaxDepth?(): number;
  onLog?(requestId: string, entry: ExecuteLogEntry): void;
  /** Absent: a sandbox run is refused. */
  sandbox?: SandboxEngines;
  /** Absent: a failed run does not say whether it changed a document. */
  documentState?(): string | null;
}

export function undoName(input: string, agent: boolean): string {
  const firstLine = input.split("\n", 1)[0].trim();
  if (agent) return truncateCodePoints(`Agent: ${firstLine}`.trim(), 40);
  return truncateCodePoints(firstLine, 40) || "Console command";
}

/**
 * Logs go out twice: live through deps.onLog, and in the result, which is what the history saves.
 * The UI replaces the live ones with the result's.
 */
export async function executeCommand(
  req: ExecuteRequest,
  deps: ExecutorDeps,
): Promise<ExecuteResult> {
  const sandbox = req.sandbox;
  if (sandbox !== undefined) {
    if (req.origin === undefined || deps.sandbox === undefined)
      return failedResult(req.requestId, req.engine, "This panel cannot run in a sandbox");
    return runSandboxed(
      { requestId: req.requestId, engine: req.engine, sandbox },
      undoName(req.input, true),
      deps.sandbox,
      (copyId) => executeOne(req, deps, copyId),
    );
  }
  return executeOne(req, deps, 0);
}

/** `sandboxId` is the hidden copy's id, 0 for none. */
async function executeOne(
  req: ExecuteRequest,
  deps: ExecutorDeps,
  sandboxId: number,
): Promise<ExecuteResult> {
  const started = Date.now();
  const logs: ExecuteLogEntry[] = [];
  // A failed agent run says whether it changed a document. A sandbox run's own report
  // covers that.
  const watch = req.origin !== undefined && sandboxId === 0 && deps.documentState !== undefined;
  const before = watch ? deps.documentState!() : null;
  try {
    const outcome = await deps.run(
      { init: deps.getInitScript(req.engine), code: req.code },
      req.engine,
      {
        // An agent's run is always one undo step, whatever the user's preference.
        undoPerCommand: req.origin !== undefined || deps.getUndoPerCommand(),
        undoName: undoName(req.input, req.origin !== undefined),
        resetSession: req.resetSession === true,
        maxDepth: deps.getMaxDepth?.(),
        // Only ExtendScript code carries Babel's helpers.
        helperEndLine: req.engine === "extendscript" ? helperEndLineOf(req) : 0,
        ...(sandboxId > 0 ? { sandboxId } : {}),
        onLog: (entry) => {
          logs.push(entry);
          deps.onLog?.(req.requestId, entry);
        },
      },
    );
    const toasts = toToastIds(outcome.toasts);
    const path = outcome.ok ? resultPath(req.input) : undefined;
    const changed =
      watch && !outcome.ok ? changedBetween(before, deps.documentState!()) : undefined;
    return {
      requestId: req.requestId,
      engine: req.engine,
      ok: outcome.ok,
      result: outcome.result,
      error: outcome.error,
      ...(path ? { path } : {}),
      logs,
      durationMs: Date.now() - started,
      ...(toasts.length > 0 ? { toasts } : {}),
      ...(changed === undefined ? {} : { documentChanged: changed }),
    };
  } catch (e) {
    // The run itself failed, as when doScript threw. An error in the user's code is an outcome.
    const message = errorMessage(e);
    return {
      ...failedResult(req.requestId, req.engine, message, Date.now() - started, logs),
      // The user stopped waiting, so how the run ends is unknown.
      ...(e instanceof RunAbandonedError ? { abandoned: true as const } : {}),
    };
  }
}
