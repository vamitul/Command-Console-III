import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  HISTORY_PAGE_DEFAULT,
  INSPECT_PAGE_DEFAULT,
  LOOKUP_PAGE_DEFAULT,
  MAX_CODE_BYTES,
  MAX_NAME_LENGTH,
  OUTLINE_LIMIT_DEFAULT,
  PAGE_MAX,
  RENDER_SIZE_DEFAULT,
  RENDER_SIZE_MAX,
  RENDER_SIZE_MIN,
  utf8Length,
  WAIT_TIMEOUT_DEFAULT_S,
  WAIT_TIMEOUT_MAX_S,
  type AgentTool,
  type CallFrame,
  type RunScriptArgs,
} from "../../types/agent-link";
import { checkExtendScript, checkText } from "./es3-check";
import { majorOfYear, yearOfMajor } from "./folders";
import { GUIDE, guideIndex, guideUri } from "./guide";
import type { CallOutcome, LinkServer, PanelLink } from "./link";
import { pngSize } from "./png";
import type { Presence } from "./presence";
import { LATE_CLEANUP_MS, removeLater } from "./temp";
import { captureError, captureWindow, type Capture } from "./screenshot";

/** Nothing here throws to the SDK. A failure is an answer with `isError`. */

export const MAX_TEXT = 200_000;
export const DEFAULT_TIMEOUT_S = 120;
/**
 * For STARTUP_GRACE_MS after the helper wakes, a call waits up to PANEL_WAIT_MS for a panel,
 * because a panel finds the helper only at its next scan.
 */
export const STARTUP_GRACE_MS = 10_000;
export const PANEL_WAIT_MS = 5_000;

const RUN_DESCRIPTION = `Run JavaScript in Adobe InDesign through the Command Console III panel, and get back the value of its last expression.

engine "extendscript": ExtendScript (ES3). The panel runs it through its Babel step first, unless the user turned that off. engine "uxp": InDesign's UXP JavaScript (modern JS, top-level await, require("indesign")). In both engines the last expression's value is the result (in UXP a final declaration, if or loop gives undefined; an explicit "return" works too).

The run is one undo step in InDesign, named "Agent: ...", and shows in the user's console. The result is Command Console III's serialized envelope: { ok, value | error, logs, durationMs }; an ExtendScript run adds babel (whether the Babel step ran) and, when check_extendscript finds something in the code, its warnings. A failed run keeps whatever it changed before the error: documentChanged: true says it changed an open document (false: nothing changed), and one undo (app.activeDocument.undo() while its step is the newest) takes the run back. Call get_context first to see the documents and the selection; read_guide("cc3") once, before your first run.

sandbox: true runs the code on a hidden copy of the document instead (document: its specifier; absent, the active document): the copy is saved to a temporary file, opened without a window, given to your code as the variable sandboxDocument (both engines), then closed unsaved and deleted (a copy an earlier run failed to close is closed first). Address it as sandboxDocument: app.activeDocument and app.documents[0] are still the user's document, and the copy can never become active. If the run changes the user's document anyway, CC3 undoes that one step and the answer's sandbox.original says so (changed, undone). render: { page, spread, size } (only with sandbox) also exports a page of the copy after the run, before it closes, returned as an image as render gives it. The answer adds sandbox: { document, original, cleanedUp, render | renderError }. Use a sandbox to try changes without touching the user's work.`;

const CONTEXT_DESCRIPTION = `What InDesign has open, from the Command Console III panel: the InDesign and CC3 versions, the documents, the selection and the measurement units.

A document with hidden: true has no window: a sandbox copy a failed run left open. It is not the user's work and never the active document; the next sandbox run closes it unsaved.

Each selection item has a specifier. To get the object back, in ExtendScript: resolve(spec). In UXP: app.doScript("resolve(arguments[0])", ScriptLanguage.JAVASCRIPT, [spec], UndoModes.AUTO_UNDO). A text specifier is character positions in its story: it moves when the story is edited before it.`;

const LOOKUP_DESCRIPTION = `Look up InDesign's scripting API in the running InDesign's own dictionary, as Command Console III's Inspector shows it: exact for this InDesign version and its installed plugins, with CC3's corrections to Adobe's text. Use it before writing code that touches a class or member you are not sure of.

query: a class name ("TextFrame", "Justification") gives the class and all its members, one line each; "Class.member" ("TextFrame.place") gives that member whole, with every argument; anything else searches names ("baseline", "tf" for TextFrame). "type:Swatch" finds members of that type; "help:words" searches the descriptions. Pass offset to page through a long class or a long list of matches.

The same API serves ExtendScript and UXP; in UXP, enumerations are objects (Justification.LEFT_ALIGN) and every object adds constructorName and equals().`;

const INSPECT_DESCRIPTION = `Read a live InDesign object's property values, a page at a time, without changing anything: no console entry, no undo step.

target: an object's specifier, as get_context's selection items and this tool's answers give them (e.g. "/document[@id=1]//rectangle[@id=239]"); absent, the application. property: the name of a collection- or array-valued property (e.g. "pages", "allPageItems") to list its items instead of the target's properties; each item comes with its specifier, to inspect in turn.

Values: a primitive as itself; an enumeration as { enum, value }; an object as { object, specifier }; a collection as { collection, length }; an array as { array: length, items: first 10 }; anything else as { text }; a property that threw as { error }. Text over 2000 characters is cut. Properties are listed A to Z; pass offset for the next page; total says how many there are.`;

const RENDER_DESCRIPTION = `See a page of an InDesign document as it prints: one page, or its whole spread, exported to a PNG image. It changes nothing in the document and leaves no undo step.

document: a document's specifier, as get_context gives it; absent, the active document. page: the page's position in the document, from 1 (not its name: a page named "iv" or "A3" is still found by position); absent, the page the document's window shows. spread: true for the page's whole spread. size: the image's longer side in pixels.

The image shows the page's content only: no guides, frame edges, pasteboard or dialogs. To see InDesign itself as the user sees it, use screenshot.`;

const OUTLINE_DESCRIPTION = `A document's structure in one call, without changing anything: its pages (name, master, item count), masters, stories (characters, paragraphs, frames, overset, paragraph styles used, paragraphs with local overrides, first 80 characters, specifier), every style family (paragraph, character, object, table, cell; names, and groups: each one's group path such as "Running/Sub", empty at the root), layers (visible, locked, item count) and links (name, status, page, path; counts by status). Lengths are points.

document: a document's specifier, as get_context gives it; absent, the active document. limit: how many items each list gives (default ${OUTLINE_LIMIT_DEFAULT}); each list says its total. overrides counts paragraphs whose formatting differs from their paragraph style, over the whole document. Use the specifiers with inspect and highlight.`;

const SCREENSHOT_DESCRIPTION = `See InDesign's window as the user sees it: the document with its guides, grids and frame edges at the current zoom, the panels, and any open dialog or alert, including one that blocks scripts from running. The answer also lists InDesign's other open windows with their titles and texts (an alert's message and buttons).

It works while a script is stuck behind a modal dialog: the capture does not go through InDesign's script engine. InDesign must not be minimised. Only InDesign's own windows show, never another app's. Windows only for now.

size: the image's longer side in pixels; the window is scaled down to it.`;

const HISTORY_DESCRIPTION = `Read the Command Console III console's history: what the user and agents ran in InDesign, and what came of it, newest first, a page at a time. Use it to see what the user was doing or what just failed, before you help.

Each entry: by ("user" or "agent: <client>"), engine, at (ISO time), code, status ("ok", "error" or "running"), value or error (CC3's serialized envelope), logs, durationMs. Code and values over 4000 characters are cut. engine, failed and by filter; offset pages; total counts the matches.`;

const HIGHLIGHT_DESCRIPTION = `Show the user what you mean in InDesign: select the object a specifier names and zoom the window to it, so they see it at once. It changes nothing in the document and leaves no undo step; it replaces the user's selection.

target: a specifier, as get_context, inspect and wait_for_selection give them. A frame or other page item is selected; text (a word, a paragraph, an insertion point) is selected and its page shown; a story (as outline gives it) is shown at its start; a page or a spread is turned to; a document is brought to the front. A document behind another comes forward first. zoom: false keeps the zoom as it is.

The answer says what happened: selected is false for a locked item (reason "locked"); page is null on the pasteboard and for overset text, where the zoom cannot follow.`;

const WAIT_DESCRIPTION = `Wait for the user to select something in InDesign, then get it: ask them in your reply to click the object you should work on, and call this. The console shows that you are waiting, with a Cancel button for the user.

Only a new selection ends the wait: what is selected now is get_context's. The answer is the selection as get_context gives it (each item's constructorName and specifier) and its document; or, with selected false, why there is none: "timeout" (nothing was selected in time) or "cancelled" (the user pressed Cancel). Selections your own run_script or highlight make never end it.`;

const CHECK_DESCRIPTION = `Check code before running it in InDesign's ExtendScript engine: what fails there or, worse, runs with no error and gives the wrong result. It reads the code only; nothing runs.

babel: whether the panel's Babel step is on (the default: true; get_context's cc3.transpileBypass is its opposite). With it on, modern syntax is rewritten to ES3 and CC3's polyfills add the ES5+ library; still missing are Promise, async/await, Symbol, getters and setters, regex lookbehind (silently never matches), named groups, BigInt, setTimeout and other globals. With it off, ES3 syntax only, and ExtendScript's own grouping of nested ternaries and of && inside || silently changes values. run_script appends the same warnings to an ExtendScript run's answer.`;

const GUIDE_DESCRIPTION = `Command Console III's guide to scripting InDesign: what is measured to work, fail or mislead in ExtendScript, UXP and InDesign's document model. With no topic, the list of topics. Read "cc3" before your first run_script; it explains how the panel runs code. The same text is served as MCP resources cc3://guide/<topic>.`;

const indesignArg = z
  .string()
  .regex(/^20\d\d$/)
  .optional()
  .describe(
    'The InDesign year, e.g. "2025"; needed only when several InDesigns have the panel open',
  );

type Text = CallToolResult;
const text = (s: string, isError = false): Text => ({
  content: [{ type: "text", text: s }],
  ...(isError ? { isError: true } : {}),
});

export function truncate(s: string, max = MAX_TEXT): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n… [truncated: ${s.length - max} of ${s.length} characters left out]`;
}

export function noPanelMessage(years: readonly number[] | undefined): string {
  const which =
    years === undefined || years.length === 0 ? "InDesign" : `InDesign ${years.join(" or ")}`;
  return `No Command Console III panel is connected. Open ${which}, show Command Console III, and turn on Preferences › AI agents › Allow agents.`;
}

const describePanel = (p: PanelLink) => `InDesign ${p.panel.year} (${p.panel.appVersion})`;

export function pickPanel(
  panels: readonly PanelLink[],
  indesign: string | undefined,
  years?: readonly number[],
): { major: number } | { error: string } {
  if (panels.length === 0) return { error: noPanelMessage(years) };
  if (indesign !== undefined) {
    const major = majorOfYear(Number(indesign));
    if (panels.some((p) => p.major === major)) return { major };
    return {
      error: `InDesign ${indesign} has no Command Console III panel connected. Connected: ${panels.map(describePanel).join(", ")}.`,
    };
  }
  if (panels.length === 1) return { major: panels[0]!.major };
  return {
    error: `Several InDesigns have the panel open: ${panels.map(describePanel).join(", ")}. Name one with "indesign", e.g. "${yearOfMajor(panels[0]!.major)}".`,
  };
}

export function outcomeText(o: CallOutcome, timeoutS: number, isRun: boolean): Text {
  switch (o.kind) {
    case "cancelled":
      return text(
        o.started
          ? "Cancelled; the run had already started in InDesign and goes on, see the console."
          : "Cancelled before it started; it did not run.",
        true,
      );
    case "busy":
      return text(
        "Too many agent calls are waiting in the panel; try again when they finish.",
        true,
      );
    case "gone":
      return text(
        o.started
          ? "The panel reloaded or closed during the run; it may have finished, see the console."
          : "The panel reloaded or closed before the call started; it did not run.",
        true,
      );
    case "timeout":
      return text(
        o.started
          ? `Still running in InDesign after ${timeoutS} s; its result will show in the console.`
          : `Did not start within ${timeoutS} s (the console was busy); it was cancelled.`,
        true,
      );
    case "reply": {
      const r = o.reply;
      if (!r.ok) return text(`${r.error.code}: ${r.error.message}`, true);
      const failed = isRun && isFailedRun(r.value);
      return text(truncate(JSON.stringify(r.value, null, 2) ?? "undefined"), failed);
    }
  }
}

function isFailedRun(v: unknown): boolean {
  return typeof v === "object" && v !== null && (v as { ok?: unknown }).ok === false;
}

export interface ToolsOptions {
  link: LinkServer;
  version: string;
  years?: readonly number[];
  startedAt?: number;
  tmpdir?: string;
  capture?: Capture;
  platform?: string;
  /** Absent in tests, where the helper is always linked. */
  presence?: Presence;
}

async function settle(opts: ToolsOptions): Promise<void> {
  const since = Date.now() - Math.max(opts.startedAt ?? 0, opts.presence?.wokeAt ?? 0);
  if (opts.link.panels().length === 0 && since < STARTUP_GRACE_MS)
    await opts.link.waitForPanel(PANEL_WAIT_MS);
}

export interface RunInput {
  engine: "extendscript" | "uxp";
  code: string;
  indesign?: string;
  timeoutSeconds?: number;
  /** Runs on a hidden copy of `document`, or of the active one when that is absent. */
  sandbox?: boolean;
  document?: string;
  render?: { page?: number; spread?: boolean; size?: number };
}

export async function runScript(
  opts: ToolsOptions,
  a: RunInput,
  signal?: AbortSignal,
): Promise<Text> {
  const bytes = utf8Length(a.code);
  if (bytes > MAX_CODE_BYTES)
    return text(`The code is ${bytes} bytes, over the ${MAX_CODE_BYTES}-byte limit.`, true);
  if (a.sandbox !== true && (a.document !== undefined || a.render !== undefined))
    return text("document and render go with sandbox: true only; nothing ran.", true);
  await settle(opts);
  const target = pickPanel(opts.link.panels(), a.indesign, opts.years);
  if ("error" in target) return text(target.error, true);
  const timeoutS = a.timeoutSeconds ?? DEFAULT_TIMEOUT_S;
  // The panel writes the copy and the image to these paths, and the helper removes them.
  const copy = a.sandbox === true ? tempPath(opts, "sandbox", ".indd") : null;
  const image = copy !== null && a.render !== undefined ? tempPath(opts, "sandbox", ".png") : null;
  const args = runScriptArgs(a, copy, image);
  let late = false;
  try {
    const o = await opts.link.call(target.major, "run_script", args, timeoutS * 1000, signal);
    late = o.kind !== "reply" && "started" in o && o.started;
    const answer = outcomeText(o, timeoutS, true);
    const checked = a.engine === "extendscript" ? withPreCheck(answer, o, a.code) : answer;
    if (image === null || o.kind !== "reply" || !o.reply.ok) return checked;
    const rendered = (o.reply.value as { sandbox?: { render?: unknown } } | null)?.sandbox?.render;
    if (rendered === undefined) return checked;
    return withImage(checked, image);
  } finally {
    for (const file of [copy, image]) if (file !== null) await removeTemp(file, late);
  }
}

function runScriptArgs(a: RunInput, copy: string | null, image: string | null): RunScriptArgs {
  const args: RunScriptArgs = { engine: a.engine, code: a.code };
  if (copy !== null) {
    args.sandbox = { path: copy };
    if (a.document !== undefined) args.sandbox.document = a.document;
    if (image !== null) args.sandbox.render = { path: image, ...a.render };
  }
  return args;
}

/**
 * A run that outlives its call may still be writing the file, or InDesign may hold it open, so then
 * it is removed later.
 */
async function removeTemp(file: string, late: boolean): Promise<void> {
  if (late) removeLater(file);
  else await fs.rm(file, { force: true }).catch(() => undefined);
}

async function withImage(answer: Text, file: string): Promise<Text> {
  let png: Buffer;
  try {
    png = await fs.readFile(file);
  } catch {
    return answer;
  }
  if (pngSize(png) === null) return answer;
  return {
    ...answer,
    content: [
      { type: "image", data: png.toString("base64"), mimeType: "image/png" },
      ...answer.content,
    ],
  };
}

/** Adds the pre-check's warnings, if any, to an ExtendScript run's answer. */
export function withPreCheck(answer: Text, o: CallOutcome, code: string): Text {
  if (o.kind !== "reply" || !o.reply.ok) return answer;
  const babel = (o.reply.value as { babel?: unknown } | null)?.babel;
  if (typeof babel !== "boolean") return answer;
  let warnings: string;
  try {
    const result = checkExtendScript(code, { babel });
    if (result.problems.length === 0) return answer;
    warnings = checkText(result);
  } catch {
    return answer; // the check is only advice, so its failure must not lose the run's answer
  }
  return { ...answer, content: [...answer.content, { type: "text", text: truncate(warnings) }] };
}

export async function getContext(
  opts: ToolsOptions,
  a: { indesign?: string },
  signal?: AbortSignal,
): Promise<Text> {
  await settle(opts);
  const panels = opts.link.panels();
  const timeoutS = 30;
  if (a.indesign !== undefined || panels.length <= 1) {
    const target = pickPanel(panels, a.indesign, opts.years);
    if ("error" in target) return text(target.error, true);
    return outcomeText(
      await opts.link.call(target.major, "get_context", {}, timeoutS * 1000, signal),
      timeoutS,
      false,
    );
  }
  const all = await Promise.all(
    panels.map(async (p) => {
      const o = await opts.link.call(p.major, "get_context", {}, timeoutS * 1000, signal);
      if (o.kind === "reply" && o.reply.ok) return { ok: true, value: o.reply.value };
      const why = outcomeText(o, timeoutS, false).content[0];
      return {
        ok: false,
        value: {
          indesign: { year: p.panel.year },
          error: why?.type === "text" ? why.text : "failed",
        },
      };
    }),
  );
  // An error only when no panel answered.
  return text(
    truncate(
      JSON.stringify(
        all.map((r) => r.value),
        null,
        2,
      ),
    ),
    all.every((r) => !r.ok),
  );
}

async function callOne(
  opts: ToolsOptions,
  tool: AgentTool,
  args: CallFrame["args"],
  indesign: string | undefined,
  timeoutS: number,
  signal?: AbortSignal,
): Promise<{ outcome: CallOutcome } | { answer: Text }> {
  await settle(opts);
  const target = pickPanel(opts.link.panels(), indesign, opts.years);
  if ("error" in target) return { answer: text(target.error, true) };
  return { outcome: await opts.link.call(target.major, tool, args, timeoutS * 1000, signal) };
}

export async function lookupApi(
  opts: ToolsOptions,
  a: { query: string; offset?: number; limit?: number; indesign?: string },
  signal?: AbortSignal,
): Promise<Text> {
  const timeoutS = 30;
  const got = await callOne(
    opts,
    "lookup_api",
    { query: a.query, offset: a.offset, limit: a.limit },
    a.indesign,
    timeoutS,
    signal,
  );
  if ("answer" in got) return got.answer;
  const o = got.outcome;
  if (o.kind === "reply" && o.reply.ok) {
    const v = o.reply.value as { text?: unknown } | null;
    if (v && typeof v.text === "string") return text(truncate(v.text));
  }
  return outcomeText(o, timeoutS, false);
}

export async function inspect(
  opts: ToolsOptions,
  a: { target?: string; property?: string; offset?: number; limit?: number; indesign?: string },
  signal?: AbortSignal,
): Promise<Text> {
  const timeoutS = 60;
  const got = await callOne(
    opts,
    "inspect",
    { target: a.target, property: a.property, offset: a.offset, limit: a.limit },
    a.indesign,
    timeoutS,
    signal,
  );
  return "answer" in got ? got.answer : outcomeText(got.outcome, timeoutS, false);
}

export async function getHistory(
  opts: ToolsOptions,
  a: {
    offset?: number;
    limit?: number;
    engine?: "extendscript" | "uxp";
    failed?: boolean;
    by?: "user" | "agent";
    indesign?: string;
  },
  signal?: AbortSignal,
): Promise<Text> {
  const timeoutS = 30;
  const { indesign, ...args } = a;
  const got = await callOne(opts, "get_history", args, indesign, timeoutS, signal);
  return "answer" in got ? got.answer : outcomeText(got.outcome, timeoutS, false);
}

export async function highlight(
  opts: ToolsOptions,
  a: { target: string; zoom?: boolean; indesign?: string },
  signal?: AbortSignal,
): Promise<Text> {
  const timeoutS = 30;
  const got = await callOne(
    opts,
    "highlight",
    { target: a.target, zoom: a.zoom },
    a.indesign,
    timeoutS,
    signal,
  );
  return "answer" in got ? got.answer : outcomeText(got.outcome, timeoutS, false);
}

/** The helper waits this much longer than the panel, so that the panel's own "timeout" arrives. */
export const WAIT_GRACE_S = 15;

export async function waitForSelection(
  opts: ToolsOptions,
  a: { timeoutSeconds?: number; indesign?: string },
  signal?: AbortSignal,
): Promise<Text> {
  const waitS = a.timeoutSeconds ?? WAIT_TIMEOUT_DEFAULT_S;
  const got = await callOne(
    opts,
    "wait_for_selection",
    { timeoutMs: waitS * 1000 },
    a.indesign,
    waitS + WAIT_GRACE_S,
    signal,
  );
  if ("answer" in got) return got.answer;
  const o = got.outcome;
  if (o.kind === "reply" && o.reply.ok) {
    const v = o.reply.value as { selected?: unknown; reason?: unknown } | null;
    if (v?.selected === false)
      return text(
        v.reason === "cancelled"
          ? "No selection: the user pressed Cancel in the console."
          : `No selection: nothing was selected in InDesign within ${waitS} s.`,
        true,
      );
  }
  if (o.kind === "timeout" && !o.started)
    return text(`No answer from the panel within ${waitS + WAIT_GRACE_S} s.`, true);
  return outcomeText(o, waitS, false);
}

export function checkCode(a: { code: string; babel?: boolean }): Text {
  const bytes = utf8Length(a.code);
  if (bytes > MAX_CODE_BYTES)
    return text(`The code is ${bytes} bytes, over the ${MAX_CODE_BYTES}-byte limit.`, true);
  return text(truncate(checkText(checkExtendScript(a.code, { babel: a.babel ?? true }))));
}

export function readGuide(a: { topic?: string }): Text {
  if (a.topic === undefined) return text(guideIndex());
  const g = GUIDE.find((t) => t.topic === a.topic);
  if (g === undefined)
    return text(`No topic "${a.topic}". Topics: ${GUIDE.map((t) => t.topic).join(", ")}.`, true);
  return text(g.text);
}

export { LATE_CLEANUP_MS };
/** The image's longer side. A larger window is scaled down to it. */
export const SCREENSHOT_SIZE_DEFAULT = 1600;

const tempPath = (opts: ToolsOptions, kind: string, ext: string) =>
  path.join(opts.tmpdir ?? os.tmpdir(), `cc3-${kind}-${randomUUID()}${ext}`);
const imagePath = (opts: ToolsOptions, kind: string) => tempPath(opts, kind, ".png");

async function imageAnswer(file: string, info: unknown): Promise<Text> {
  let png: Buffer;
  try {
    png = await fs.readFile(file);
  } catch {
    return text(`The image was not written where expected (${file}).`, true);
  }
  const size = pngSize(png);
  if (size === null) return text("The image written is not a PNG.", true);
  return {
    content: [
      { type: "image", data: png.toString("base64"), mimeType: "image/png" },
      {
        type: "text",
        text: JSON.stringify(
          { ...(info as object), image: { ...size, bytes: png.length } },
          null,
          2,
        ),
      },
    ],
  };
}

/** The panel exports to a file that the helper names, reads and removes. */
export async function renderPage(
  opts: ToolsOptions,
  a: { document?: string; page?: number; spread?: boolean; size?: number; indesign?: string },
  signal?: AbortSignal,
): Promise<Text> {
  const timeoutS = 60;
  const file = imagePath(opts, "render");
  let late = false;
  try {
    const got = await callOne(
      opts,
      "render",
      { path: file, document: a.document, page: a.page, spread: a.spread, size: a.size },
      a.indesign,
      timeoutS,
      signal,
    );
    if ("answer" in got) return got.answer;
    const o = got.outcome;
    if (o.kind === "reply" && o.reply.ok) return await imageAnswer(file, o.reply.value);
    late = o.kind !== "reply" && "started" in o && o.started;
    return outcomeText(o, timeoutS, false);
  } finally {
    await removeTemp(file, late);
  }
}

export async function outlineDocument(
  opts: ToolsOptions,
  a: { document?: string; limit?: number; indesign?: string },
  signal?: AbortSignal,
): Promise<Text> {
  const timeoutS = 120;
  const got = await callOne(
    opts,
    "outline",
    { document: a.document, limit: a.limit },
    a.indesign,
    timeoutS,
    signal,
  );
  return "answer" in got ? got.answer : outcomeText(got.outcome, timeoutS, false);
}

export async function screenshot(
  opts: ToolsOptions,
  a: { size?: number; indesign?: string },
  signal?: AbortSignal,
): Promise<Text> {
  const platform = opts.platform ?? process.platform;
  if (platform !== "win32")
    return text("screenshot works on Windows only for now; render shows a page anywhere.", true);
  // The InDesign asked for, or the only one connected. With 0, the only one running is captured.
  let major = 0;
  if (a.indesign !== undefined) major = majorOfYear(Number(a.indesign));
  else {
    const panels = opts.link.panels();
    if (panels.length === 1) major = panels[0]!.major;
  }
  const size = a.size ?? SCREENSHOT_SIZE_DEFAULT;
  const file = imagePath(opts, "screenshot");
  try {
    const got = await (opts.capture ?? captureWindow)({ major, size, out: file }, signal);
    if (!got.ok) return text(captureError(got, major), true);
    return await imageAnswer(file, {
      indesign: { year: yearOfMajor(got.major), version: got.version },
      window: { width: got.sourceWidth, height: got.sourceHeight },
      windows: got.windows,
    });
  } finally {
    await fs.rm(file, { force: true }).catch(() => undefined);
  }
}

const offsetArg = z.number().int().min(0).optional().describe("Where the page starts; default 0");
const limitArg = (def: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(PAGE_MAX)
    .optional()
    .describe(`How many to give; default ${def}, at most ${PAGE_MAX}`);

/** For a tool that needs the panel: the helper stays awake while it runs. */
function linked<A, E>(opts: ToolsOptions, fn: (a: A, e: E) => Promise<Text>) {
  return async (a: A, e: E): Promise<Text> => {
    opts.presence?.enter();
    try {
      return await fn(a, e);
    } finally {
      opts.presence?.leave();
    }
  };
}

export function createServer(opts: ToolsOptions): McpServer {
  const server = new McpServer({ name: "cc3", version: opts.version });
  server.registerTool(
    "run_script",
    {
      title: "Run a script in InDesign",
      description: RUN_DESCRIPTION,
      inputSchema: {
        engine: z.enum(["extendscript", "uxp"]).describe("The script engine"),
        code: z.string().describe("The script; its last expression is the result"),
        sandbox: z
          .boolean()
          .optional()
          .describe("Run on a hidden copy of the document, given to the code as sandboxDocument"),
        document: z
          .string()
          .min(1)
          .max(MAX_NAME_LENGTH)
          .optional()
          .describe("With sandbox: the document to copy (a specifier); absent, the active one"),
        render: z
          .object({
            page: z.number().int().min(1).optional().describe("The page's position, from 1"),
            spread: z.boolean().optional().describe("The page's whole spread"),
            size: z
              .number()
              .int()
              .min(RENDER_SIZE_MIN)
              .max(RENDER_SIZE_MAX)
              .optional()
              .describe(`The image's longer side in pixels; default ${RENDER_SIZE_DEFAULT}`),
          })
          .optional()
          .describe("With sandbox: export a page of the copy after the run, as an image"),
        indesign: indesignArg,
        timeoutSeconds: z
          .number()
          .int()
          .min(1)
          .max(600)
          .optional()
          .describe(`How long to wait for the result; default ${DEFAULT_TIMEOUT_S}`),
      },
    },
    linked(opts, (a, extra) => runScript(opts, a, extra.signal)),
  );
  server.registerTool(
    "outline",
    {
      title: "Outline an InDesign document",
      description: OUTLINE_DESCRIPTION,
      inputSchema: {
        document: z
          .string()
          .min(1)
          .max(MAX_NAME_LENGTH)
          .optional()
          .describe("A document's specifier; absent, the active document"),
        limit: limitArg(OUTLINE_LIMIT_DEFAULT),
        indesign: indesignArg,
      },
      annotations: { readOnlyHint: true },
    },
    linked(opts, (a, extra) => outlineDocument(opts, a, extra.signal)),
  );
  server.registerTool(
    "get_context",
    {
      title: "Get InDesign's context",
      description: CONTEXT_DESCRIPTION,
      inputSchema: { indesign: indesignArg },
      annotations: { readOnlyHint: true },
    },
    linked(opts, (a, extra) => getContext(opts, a, extra.signal)),
  );
  server.registerTool(
    "lookup_api",
    {
      title: "Look up InDesign's scripting API",
      description: LOOKUP_DESCRIPTION,
      inputSchema: {
        query: z
          .string()
          .min(1)
          .max(MAX_NAME_LENGTH)
          .describe('A class ("TextFrame"), a member ("TextFrame.place"), or words to search'),
        offset: offsetArg,
        limit: limitArg(LOOKUP_PAGE_DEFAULT),
        indesign: indesignArg,
      },
      annotations: { readOnlyHint: true },
    },
    linked(opts, (a, extra) => lookupApi(opts, a, extra.signal)),
  );
  server.registerTool(
    "inspect",
    {
      title: "Inspect a live InDesign object",
      description: INSPECT_DESCRIPTION,
      inputSchema: {
        target: z
          .string()
          .min(1)
          .max(MAX_NAME_LENGTH)
          .optional()
          .describe("The object's specifier; absent, the application"),
        property: z
          .string()
          .min(1)
          .max(MAX_NAME_LENGTH)
          .optional()
          .describe("A collection- or array-valued property whose items to list"),
        offset: offsetArg,
        limit: limitArg(INSPECT_PAGE_DEFAULT),
        indesign: indesignArg,
      },
      annotations: { readOnlyHint: true },
    },
    linked(opts, (a, extra) => inspect(opts, a, extra.signal)),
  );
  const sizeArg = (def: number) =>
    z
      .number()
      .int()
      .min(RENDER_SIZE_MIN)
      .max(RENDER_SIZE_MAX)
      .optional()
      .describe(`The image's longer side in pixels; default ${def}`);
  server.registerTool(
    "render",
    {
      title: "Render a page of an InDesign document",
      description: RENDER_DESCRIPTION,
      inputSchema: {
        document: z
          .string()
          .min(1)
          .max(MAX_NAME_LENGTH)
          .optional()
          .describe("The document's specifier; absent, the active document"),
        page: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("The page's position, from 1; absent, the page the window shows"),
        spread: z.boolean().optional().describe("true: the page's whole spread"),
        size: sizeArg(RENDER_SIZE_DEFAULT),
        indesign: indesignArg,
      },
      annotations: { readOnlyHint: true },
    },
    linked(opts, (a, extra) => renderPage(opts, a, extra.signal)),
  );
  server.registerTool(
    "screenshot",
    {
      title: "Screenshot InDesign's window",
      description: SCREENSHOT_DESCRIPTION,
      inputSchema: { size: sizeArg(SCREENSHOT_SIZE_DEFAULT), indesign: indesignArg },
      annotations: { readOnlyHint: true },
    },
    (a, extra) => screenshot(opts, a, extra.signal),
  );
  server.registerTool(
    "get_history",
    {
      title: "Read the console's history",
      description: HISTORY_DESCRIPTION,
      inputSchema: {
        offset: offsetArg,
        limit: limitArg(HISTORY_PAGE_DEFAULT),
        engine: z.enum(["extendscript", "uxp"]).optional().describe("Only this engine's runs"),
        failed: z.boolean().optional().describe("true: only the runs that failed"),
        by: z
          .enum(["user", "agent"])
          .optional()
          .describe('"user": only the user\'s runs; "agent": only agents\''),
        indesign: indesignArg,
      },
      annotations: { readOnlyHint: true },
    },
    linked(opts, (a, extra) => getHistory(opts, a, extra.signal)),
  );
  server.registerTool(
    "highlight",
    {
      title: "Show an object to the user in InDesign",
      description: HIGHLIGHT_DESCRIPTION,
      inputSchema: {
        target: z
          .string()
          .min(1)
          .max(MAX_NAME_LENGTH)
          .describe("The object's specifier, as get_context and inspect give them"),
        zoom: z.boolean().optional().describe("false: keep the zoom as it is; default true"),
        indesign: indesignArg,
      },
      // It replaces the user's selection and zoom, so a client should ask first.
      annotations: { readOnlyHint: false },
    },
    linked(opts, (a, extra) => highlight(opts, a, extra.signal)),
  );
  server.registerTool(
    "wait_for_selection",
    {
      title: "Wait for the user to select something",
      description: WAIT_DESCRIPTION,
      inputSchema: {
        timeoutSeconds: z
          .number()
          .int()
          .min(1)
          .max(WAIT_TIMEOUT_MAX_S)
          .optional()
          .describe(`How long to wait; default ${WAIT_TIMEOUT_DEFAULT_S}`),
        indesign: indesignArg,
      },
      annotations: { readOnlyHint: true },
    },
    linked(opts, (a, extra) => waitForSelection(opts, a, extra.signal)),
  );
  server.registerTool(
    "check_extendscript",
    {
      title: "Check code for ExtendScript",
      description: CHECK_DESCRIPTION,
      inputSchema: {
        code: z.string().describe("The ExtendScript code to check"),
        babel: z
          .boolean()
          .optional()
          .describe("Whether the panel's Babel step is on; default true"),
      },
      annotations: { readOnlyHint: true },
    },
    (a) => checkCode(a),
  );
  server.registerTool(
    "read_guide",
    {
      title: "Read the InDesign scripting guide",
      description: GUIDE_DESCRIPTION,
      inputSchema: {
        topic: z
          .enum(GUIDE.map((g) => g.topic) as [string, ...string[]])
          .optional()
          .describe("The topic; absent, the list"),
      },
      annotations: { readOnlyHint: true },
    },
    (a) => readGuide(a),
  );
  for (const g of GUIDE)
    server.registerResource(
      `guide-${g.topic}`,
      guideUri(g.topic),
      { title: g.title, description: g.about, mimeType: "text/markdown" },
      (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: g.text }] }),
    );
  return server;
}
