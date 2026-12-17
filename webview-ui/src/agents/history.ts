import { HISTORY_PAGE_DEFAULT, PAGE_MAX, type HistoryArgs } from "../../../types/agent-link";
import type { ConsoleEntry } from "../../../types/messages";
import { isSystemEntry } from "../hooks/console-entries";

/**
 * Answered from the panel's own list: both engines, user and agent runs, restored history. The
 * console's own messages (`:help`, the trim notice) are not runs and are left out.
 */

export const HISTORY_TEXT_MAX = 4000;
export const HISTORY_LOGS_MAX = 20;

export interface HistoryItem {
  /** "user", or "agent: <client>". */
  by: string;
  engine: ConsoleEntry["engine"];
  at: string;
  code: string;
  /** "running" until its result arrives. */
  status: "ok" | "error" | "running";
  value?: unknown;
  error?: unknown;
  logs?: unknown[];
  moreLogs?: number;
  durationMs?: number;
}

export interface HistoryAnswer {
  total: number;
  offset: number;
  entries: HistoryItem[];
}

const cut = (s: string) =>
  s.length <= HISTORY_TEXT_MAX
    ? s
    : `${s.slice(0, HISTORY_TEXT_MAX)}… [cut: ${s.length} characters in all]`;

function envelope(v: unknown): unknown {
  if (v === undefined) return undefined;
  let json: string | undefined;
  try {
    json = JSON.stringify(v);
  } catch {
    return { text: "[not serializable]" };
  }
  if (json === undefined || json.length <= HISTORY_TEXT_MAX) return v;
  return { text: cut(json) };
}

const isRun = (e: ConsoleEntry & { kind?: string }) => !isSystemEntry(e);

const failed = (e: ConsoleEntry) => e.result !== undefined && !e.result.ok;

export function historyAnswer(
  entries: readonly (ConsoleEntry & { kind?: string })[],
  args: HistoryArgs,
): HistoryAnswer {
  const matching = entries.filter(
    (e) =>
      isRun(e) &&
      (args.engine === undefined || e.engine === args.engine) &&
      (args.failed !== true || failed(e)) &&
      (args.by === undefined || (args.by === "agent") === (e.origin !== undefined)),
  );
  const offset = Math.max(0, args.offset ?? 0);
  const limit = Math.min(PAGE_MAX, Math.max(1, args.limit ?? HISTORY_PAGE_DEFAULT));
  const page: HistoryItem[] = [];
  for (let i = matching.length - 1 - offset; i >= 0 && page.length < limit; i--)
    page.push(item(matching[i]!));
  return { total: matching.length, offset, entries: page };
}

function item(e: ConsoleEntry): HistoryItem {
  const r = e.result;
  const base: HistoryItem = {
    by: e.origin ? `agent: ${e.origin.client}` : "user",
    engine: e.engine,
    // A Date holds ±8.64e15 ms; past it toISOString throws.
    at: Math.abs(e.timestamp) <= 8.64e15 ? new Date(e.timestamp).toISOString() : "",
    code: cut(e.input),
    status: r === undefined ? "running" : r.ok ? "ok" : "error",
  };
  if (r === undefined) return base;
  const logs = Array.isArray(r.logs) ? r.logs : [];
  return {
    ...base,
    ...(r.ok ? { value: envelope(r.result) } : { error: envelope(r.error) }),
    ...(logs.length > 0 ? { logs: logs.slice(0, HISTORY_LOGS_MAX).map(envelope) } : {}),
    ...(logs.length > HISTORY_LOGS_MAX ? { moreLogs: logs.length - HISTORY_LOGS_MAX } : {}),
    durationMs: r.durationMs,
  };
}
