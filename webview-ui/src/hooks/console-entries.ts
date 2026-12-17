import type { ConsoleEngine, ConsoleEntry, ExecuteLogEntry } from "../../../types/messages";

/** Keep this file free of React and the bridge: its tests run without a DOM. */

/** The extra fields exist only in the panel and are never persisted. */
export type UiConsoleEntry = ConsoleEntry & {
  /** Streamed while the command runs. The result's `logs` is the complete list and replaces it. */
  liveLogs?: ExecuteLogEntry[];
  /** Set on the panel's own entries. "notice" is the trim warning. */
  kind?: "notice" | "system";
};

/** Old saved entries have no `kind`, only the "sys-" prefix. */
export function isSystemEntry(e: { requestId: string; kind?: string }): boolean {
  return e.kind === "notice" || e.kind === "system" || e.requestId.startsWith("sys-");
}

/** Names the beta, because every beta build has the same file name. */
export function buildLabel(version: string, beta: boolean): string {
  return `Command Console III ${version}${beta ? " (Beta)" : ""}`;
}

const HELP_LINES = [
  "Metacommands:",
  "  :cls            clear the active engine's output",
  "  :cls all        clear both engines' output",
  "  :cls uxp | es   clear one engine's output",
  "  :history clear  clear the input history",
  "  :reset          reset the engine session ($M and cached defs)",
  "  :help           this text",
  "",
  "Keys:",
  "  Enter        run    ·  Shift+Enter  new line",
  "  ArrowUp/Down history (at first/last line)",
];

export function helpText(build: string): string {
  return [build, "", ...HELP_LINES].join("\n");
}

/** The engines that `:cls <scope>` clears, or null for an unknown scope. */
export function parseClsScope(scope: string, activeEngine: ConsoleEngine): ConsoleEngine[] | null {
  if (scope === "") return [activeEngine];
  if (scope === "all") return ["uxp", "extendscript"];
  if (scope === "uxp") return ["uxp"];
  if (scope === "es" || scope === "extendscript") return ["extendscript"];
  return null;
}

/**
 * Only filters the view: what Enter runs depends on settings.engine alone. System entries
 * always show.
 */
export function filterEntriesForDisplay<
  T extends { engine: ConsoleEngine; requestId: string; kind?: string },
>(entries: T[], displayFilter: "all" | ConsoleEngine): T[] {
  if (displayFilter === "all") return entries;
  return entries.filter((e) => e.engine === displayFilter || isSystemEntry(e));
}

export function systemEntry(engine: ConsoleEngine, input: string, text: string): UiConsoleEntry {
  const requestId = `sys-${crypto.randomUUID()}`;
  return {
    requestId,
    engine,
    input,
    kind: "system",
    timestamp: Date.now(),
    result: {
      requestId,
      engine,
      ok: true,
      result: { dataType: "UKN", response: text },
      logs: [],
      durationMs: 0,
    },
  };
}

/** Whichever command pushed the count over the cap causes it, so it echoes no input. */
export function trimNoticeEntry(engine: ConsoleEngine, max: number): UiConsoleEntry {
  const base = systemEntry(
    engine,
    "",
    `Entry limit (${max.toLocaleString()}) reached — oldest entries are being dropped. Adjust in Preferences.`,
  );
  return { ...base, kind: "notice" };
}

/**
 * The host drops the oldest first too. `trimmed` lets the caller show its one-time
 * notice.
 */
export function capEntriesOldestFirst<T>(
  entries: T[],
  max: number,
): { entries: T[]; trimmed: boolean } {
  if (entries.length <= max) return { entries, trimmed: false };
  return { entries: entries.slice(entries.length - max), trimmed: true };
}

/**
 * Searches from the end, because the entry is almost always the last one and EXEC_LOG can fire many
 * times per command over a long history. Returns the same array when nothing matches, so
 * React skips the render.
 */
export function updateEntryFromTail<T extends { requestId: string }>(
  entries: T[],
  requestId: string,
  update: (entry: T) => T,
): T[] {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].requestId === requestId) {
      const next = entries.slice();
      next[i] = update(next[i]);
      return next;
    }
  }
  return entries;
}
