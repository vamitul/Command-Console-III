import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { ValueTree } from "./ValueTree";
import { LogLine, useCopyRow } from "./CopyMenu";
import { IconAgent, IconSandbox, IconLevelError, IconLevelLog, IconLevelWarn } from "./icons";
import type { Envelope, ExecuteLogEntry, LogLevel } from "../../../../types/messages";
import { isSystemEntry, type UiConsoleEntry } from "../../hooks/console-entries";

const levelStyles: Record<LogLevel, string> = {
  log: "text-text-500 bg-log-row-500",
  info: "text-accent-300",
  warn: "text-warn-500 bg-warn-row-500",
  error: "text-error-500 bg-error-row-500",
};

const engineLabels = { uxp: "UXP", extendscript: "ES" } as const;
const engineTint = {
  uxp: "text-engine-uxp-500 border-engine-uxp-500/40",
  extendscript: "text-engine-es-500 border-engine-es-500/40",
} as const;

export const STOP_WAITING_AFTER_MS = 30_000;

function useAtLeast(since: number, ms: number, active: boolean): boolean {
  const left = since + ms - Date.now();
  const [reached, setReached] = useState(left <= 0);
  useEffect(() => {
    if (!active || reached) return;
    const timer = setTimeout(() => setReached(true), Math.max(0, since + ms - Date.now()));
    return () => clearTimeout(timer);
  }, [active, reached, since, ms]);
  return active && (reached || left <= 0);
}

export function OutputEntry({
  entry,
  showEngineTag,
  onStopWaiting,
}: {
  entry: UiConsoleEntry;
  showEngineTag?: boolean;
  onStopWaiting?: (requestId: string) => void;
}) {
  const { input, engine, result } = entry;
  // An ExtendScript run blocks the host, so only a UXP run can be given up on.
  const canStop = useAtLeast(
    entry.timestamp,
    STOP_WAITING_AFTER_MS,
    !result && engine === "uxp" && onStopWaiting !== undefined && entry.kind !== "notice",
  );
  // The final result has the complete list, including the lines streamed during the run.
  const logs = result?.logs ?? entry.liveLogs ?? [];
  const isSystem = isSystemEntry(entry);

  // Nobody typed a trim notice, so it is not shown as a command and its response.
  if (entry.kind === "notice") {
    const text =
      result?.result?.dataType === "UKN" ? result.result.response : "Entry limit reached.";
    return (
      <div className="px-gui-xl py-gui-sm border-b border-border-800 text-center text-xs text-warn-500">
        — {text} —
      </div>
    );
  }

  // The data-* hooks are for test/support/panel.ts, which drives the harness and the real panel.
  return (
    <div
      className="px-gui-xl py-gui-lg border-b border-border-800 hover:bg-widget-background-600/30"
      data-entry={entry.requestId}
      data-engine={engine}
      data-state={!result ? "running" : result.ok ? "ok" : result.abandoned ? "abandoned" : "error"}
    >
      <div className="flex items-baseline gap-gui-lg">
        <span className="text-text-700 select-none shrink-0">›</span>
        <pre className="whitespace-pre-wrap break-words flex-1 min-w-0 text-text-600 font-mono">
          {input}
        </pre>
        {/* The agent sends its own name, so it is shown as text, never as markup. */}
        {entry.origin?.kind === "agent" && (
          <span
            data-origin="agent"
            className="inline-flex items-center gap-gui-sm text-2xs border rounded-xs px-gui-sm select-none self-center
              text-accent-400 border-accent-400/40 min-w-0 max-w-[16em]"
            data-sandbox={entry.origin.sandbox === true ? "true" : undefined}
            title={
              entry.origin.sandbox === true
                ? `Run by an AI agent on a hidden copy of the document, closed after: ${entry.origin.client}`
                : `Run by an AI agent: ${entry.origin.client}`
            }
          >
            {/* When space is short the name truncates, never an icon. */}
            <IconAgent className="shrink-0" role="img" aria-label="agent" />
            <span data-part="client" className="min-w-0 truncate tracking-wide">
              {entry.origin.client}
            </span>
            {entry.origin.sandbox === true && (
              <IconSandbox
                data-part="sandbox"
                className="shrink-0"
                role="img"
                aria-label="sandbox: your document was not touched"
              />
            )}
          </span>
        )}
        {!isSystem && (
          <span
            className={cn(
              "text-2xs border rounded-xs px-gui-sm select-none shrink-0 self-center tracking-wide",
              showEngineTag ? engineTint[engine] : "text-text-700 border-widget-border-500",
            )}
            title={engine === "uxp" ? "Ran in the UXP engine" : "Ran in the ExtendScript engine"}
          >
            {engineLabels[engine]}
          </span>
        )}
      </div>

      {logs.map((log, i) => (
        <LogRow key={i} log={log} input={input} />
      ))}

      {result &&
        (result.ok ? (
          result.result && (
            <div className="flex items-start gap-gui-lg pt-gui-sm" data-part="result">
              <span className="text-text-800 select-none shrink-0">←</span>
              <div className="flex-1 min-w-0">
                <ValueTree env={result.result} path={result.path} source={input} />
              </div>
            </div>
          )
        ) : result.abandoned ? (
          // The run was given up on and did not fail, so it has no error styling.
          <div
            className="ml-(--entry-indent) pt-gui-sm text-warn-500 italic text-xs"
            data-part="abandoned"
          >
            {abandonedText(result.error)}
          </div>
        ) : (
          <div
            className="ml-(--entry-indent) mt-gui-sm bg-error-row-500 border-l-2 border-error-500 rounded-xs px-gui-lg py-gui-sm"
            data-part="error"
          >
            {result.error && <ValueTree env={result.error} thrown />}
          </div>
        ))}

      {/* Rare messages keep their full wording. */}
      {!result && (
        <div className="ml-(--entry-indent) pt-gui-sm text-text-700 italic text-xs">
          running…{engine === "extendscript" && " InDesign may be unresponsive"}
          {canStop && (
            <button
              type="button"
              data-action="stop-waiting"
              onClick={() => onStopWaiting?.(entry.requestId)}
              className="ml-gui-lg not-italic font-sans px-gui-lg py-gui-xs rounded-sm text-text-700
                hover:text-text-500 hover:bg-widget-background-500 transition-colors"
              title="Stop waiting for this command's result. It may still be running in InDesign."
            >
              Stop waiting
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function abandonedText(error: Envelope | undefined): string {
  const message =
    error?.dataType === "ERROR" ? (error.response as { message?: unknown }).message : undefined;
  return typeof message === "string" && message !== ""
    ? message
    : "Stopped waiting for this command. It may still be running in InDesign.";
}

function LogRow({ log, input }: { log: ExecuteLogEntry; input: string }) {
  const copy = useCopyRow(
    useMemo(() => ({ kind: "log" as const, parts: log.parts, source: input }), [log.parts, input]),
  );
  return (
    <div
      {...copy}
      tabIndex={copy.onContextMenu ? -1 : undefined}
      className={cn(
        "flex items-start gap-gui-sm ml-(--entry-indent) mt-gui-sm rounded-xs px-gui-lg py-gui-xs outline-none",
        levelStyles[log.level],
      )}
      data-part="log"
      data-level={log.level}
    >
      {/*
       * The box is as tall as one line of the log's text (1.5, set in index.css), so every icon
       * lines up with the first line.
       */}
      <span className="select-none shrink-0 w-[1.2em] h-[1.5em] flex items-center justify-center">
        {log.level === "error" ? (
          <IconLevelError className="w-[0.85em] h-[0.85em]" />
        ) : log.level === "warn" ? (
          <IconLevelWarn className="w-[0.85em] h-[0.85em]" />
        ) : (
          <IconLevelLog className="w-[0.85em] h-[0.85em]" />
        )}
      </span>
      <div className="flex-1 min-w-0 flex flex-wrap gap-x-gui-lg">
        {/*
         * Without min-w-0 and max-w-full, a collapsed object's one-line summary pushes the row
         * sideways. An expanded tree takes the whole line, because its labels wrap at 60%
         * of its width and short keys would wrap mid-word.
         */}
        <LogLine parts={log.parts}>
          {log.parts.map((part, j) => (
            <div key={j} className="min-w-0 max-w-full has-aria-expanded:basis-full">
              <ValueTree env={part} source={input} />
            </div>
          ))}
        </LogLine>
      </div>
    </div>
  );
}
