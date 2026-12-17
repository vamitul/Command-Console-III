import type { AgentRender, ExecuteResult, SandboxReport } from "../../types/messages";
import type { SandboxArgs } from "../../types/agent-link";
import { RENDER_SIZE_DEFAULT } from "../../types/agent-link";
import type {
  DictionaryOutcome,
  RenderRequest,
  SandboxCloseRequest,
  SandboxOpenRequest,
} from "../console/run-script";
import { toRender } from "./render";
import {
  errorMessage,
  failedResult,
  isObject as isObj,
  isString as isStr,
} from "../../types/guards";

const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

export interface SandboxOpened {
  /** `modified`: before the copy was made. */
  document: { name: string; specifier: string | null; id: number; modified: boolean };
  copy: { id: number; name: string };
  undo: { count: number; top: string };
}

export function toSandboxOpened(v: unknown): SandboxOpened | null {
  if (!isObj(v) || !isObj(v.document) || !isObj(v.copy) || !isObj(v.undo)) return null;
  const { document: d, copy: c, undo: u } = v;
  if (!isStr(d.name) || !(d.specifier === null || isStr(d.specifier)) || !isId(d.id)) return null;
  if (typeof d.modified !== "boolean") return null;
  if (!isId(c.id) || !isStr(c.name) || c.id === d.id) return null;
  if (!isCount(u.count) || !isStr(u.top)) return null;
  return {
    document: { name: d.name, specifier: d.specifier, id: d.id, modified: d.modified },
    copy: { id: c.id, name: c.name },
    undo: { count: u.count, top: u.top },
  };
}

export interface SandboxClosed {
  original: NonNullable<SandboxReport["original"]>;
  copyClosed: boolean;
  deleted: boolean;
  problem?: string;
}

export function toSandboxClosed(v: unknown): SandboxClosed | null {
  if (!isObj(v) || !isObj(v.original)) return null;
  const o = v.original;
  if (
    typeof o.changed !== "boolean" ||
    typeof o.undone !== "boolean" ||
    typeof o.closed !== "boolean" ||
    !(o.modified === null || typeof o.modified === "boolean")
  )
    return null;
  if (typeof v.copyClosed !== "boolean" || typeof v.deleted !== "boolean") return null;
  if (v.problem !== undefined && !isStr(v.problem)) return null;
  const out: SandboxClosed = {
    original: { changed: o.changed, undone: o.undone, closed: o.closed, modified: o.modified },
    copyClosed: v.copyClosed,
    deleted: v.deleted,
  };
  if (v.problem !== undefined) out.problem = v.problem;
  return out;
}

export interface SandboxEngines {
  open(req: SandboxOpenRequest): Promise<DictionaryOutcome>;
  render(req: RenderRequest): Promise<DictionaryOutcome>;
  close(req: SandboxCloseRequest): Promise<DictionaryOutcome>;
}

function failure(
  requestId: string,
  engine: ExecuteResult["engine"],
  message: string,
  started: number,
): ExecuteResult {
  return failedResult(requestId, engine, message, Date.now() - started);
}

const why = (o: DictionaryOutcome, fallback: string) => (o.ok ? fallback : o.message);

type OpenStep = { failed: ExecuteResult } | { failed?: undefined; opened: SandboxOpened | null };

async function openCopy(
  req: { requestId: string; engine: ExecuteResult["engine"]; sandbox: SandboxArgs },
  engines: SandboxEngines,
  started: number,
): Promise<OpenStep> {
  const couldNot = (why: string) =>
    failure(req.requestId, req.engine, `The sandbox copy could not be made: ${why}`, started);
  try {
    const out = await engines.open({ path: req.sandbox.path, document: req.sandbox.document });
    if (!out.ok) return { failed: couldNot(out.message) };
    return { opened: toSandboxOpened(out.data) };
  } catch (e) {
    return { failed: couldNot(errorMessage(e)) };
  }
}

async function renderCopy(
  r: NonNullable<SandboxArgs["render"]>,
  copyId: number,
  engines: SandboxEngines,
): Promise<{ render?: AgentRender; renderError?: string }> {
  try {
    const out = await engines.render({
      path: r.path,
      document: `/document[@id=${copyId}]`,
      page: r.page ?? 0,
      spread: r.spread === true,
      size: r.size ?? RENDER_SIZE_DEFAULT,
    });
    const checked = out.ok ? toRender(out.data) : null;
    if (checked !== null) return { render: checked };
    return { renderError: why(out, "The render engine sent an answer that is not a render") };
  } catch (e) {
    return { renderError: errorMessage(e) };
  }
}

async function closeCopy(
  path: string,
  opened: SandboxOpened | null,
  undoName: string,
  engines: SandboxEngines,
): Promise<{ closed: SandboxClosed | null; closeError?: string }> {
  try {
    const out = await engines.close({
      path,
      originalId: opened?.document.id ?? 0,
      copyId: opened?.copy.id ?? 0,
      undoCount: opened?.undo.count ?? 0,
      undoTop: opened?.undo.top ?? "",
      undoName,
    });
    const closed = out.ok ? toSandboxClosed(out.data) : null;
    if (closed === null)
      return {
        closed,
        closeError: why(out, "The sandbox engine sent an answer that is not a close"),
      };
    return { closed };
  } catch (e) {
    return { closed: null, closeError: errorMessage(e) };
  }
}

function cleanupProblem(
  closed: SandboxClosed | null,
  closeError: string | undefined,
  cleanedUp: boolean,
): string | undefined {
  if (closeError !== undefined) return closeError;
  if (closed?.problem !== undefined) return closed.problem;
  if (cleanedUp) return undefined;
  return !closed?.copyClosed ? "the copy did not close" : "the copy's file was not deleted";
}

/**
 * Runs on a copy of the document. Once the copy was made, it is closed unsaved and its
 * file deleted on every path. The close also puts the user's own document back if the run reached
 * it. A step that throws is reported, never thrown.
 */
export async function runSandboxed(
  req: { requestId: string; engine: ExecuteResult["engine"]; sandbox: SandboxArgs },
  undoName: string,
  engines: SandboxEngines,
  run: (copyId: number) => Promise<ExecuteResult>,
): Promise<ExecuteResult> {
  const started = Date.now();
  const { sandbox } = req;
  const step = await openCopy(req, engines, started);
  if (step.failed !== undefined) return step.failed;
  const { opened } = step;
  // After a malformed answer the copy may still be open: closeCopy finds it by its path.
  let result: ExecuteResult;
  let renderStep: { render?: AgentRender; renderError?: string } = {};
  if (opened === null) {
    result = failure(
      req.requestId,
      req.engine,
      "The sandbox engine sent an answer that is not a copy",
      started,
    );
  } else {
    result = await run(opened.copy.id);
    if (sandbox.render !== undefined)
      renderStep = await renderCopy(sandbox.render, opened.copy.id, engines);
  }
  const { closed, closeError } = await closeCopy(sandbox.path, opened, undoName, engines);
  if (opened === null) return result;
  const cleanedUp = closed !== null && closed.copyClosed && closed.deleted;
  const report: SandboxReport = {
    document: {
      name: opened.document.name,
      specifier: opened.document.specifier,
      modified: opened.document.modified,
    },
    cleanedUp,
  };
  if (closed !== null) report.original = closed.original;
  const problem = cleanupProblem(closed, closeError, cleanedUp);
  if (problem !== undefined) report.cleanupError = problem;
  if (renderStep.render !== undefined) report.render = renderStep.render;
  if (renderStep.renderError !== undefined) report.renderError = renderStep.renderError;
  return { ...result, sandbox: report };
}
