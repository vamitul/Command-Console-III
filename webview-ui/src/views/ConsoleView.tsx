import { useCallback, useEffect, useRef, useState } from "react";
import type { LookupArgs } from "../../../types/agent-link";
import type { LookupAnswer } from "../agents/lookup";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { consoleFontStyle } from "../utils/console-font";
import { useConsole } from "../hooks/useConsole";
import { useToasts } from "../hooks/useToasts";
import { Toast } from "../components/console/Toast";
import { CodeInput } from "../components/console/CodeInput";
import { ConsoleOutput } from "../components/console/ConsoleOutput";
import { CopyMenuProvider } from "../components/console/CopyMenu";
import { maxDepthOf } from "../../../types/guards";
import { IconAgent, IconClear, IconGear } from "../components/console/icons";
import { StatusBar } from "../components/console/StatusBar";
import type {
  ConsoleEngine,
  ConsoleSettings,
  ExecuteResult,
  ToastId,
} from "../../../types/messages";
import { useInspectorClasses } from "../components/console/InspectorLink";
import { hasGuess, NO_HINT, rootScope } from "../utils/enum-resolve";

/**
 * The font size setting scales only the input and the output. Inside a `.console-scale`
 * root (index.css) the text, padding and line heights follow `--console-font-size`. The chrome
 * outside keeps its size.
 */

const filterChips: { id: "all" | ConsoleEngine; label: string }[] = [
  { id: "extendscript", label: "ExtendScript" },
  { id: "uxp", label: "UXP" },
  { id: "all", label: "All" },
];

const clearTitle: Record<"all" | ConsoleEngine, string> = {
  all: "Clear all output (both engines and system lines)",
  extendscript: "Clear the ExtendScript output",
  uxp: "Clear the UXP output",
};

/**
 * - `onSettings` gets the settings when they are restored and on each change.
 * - `toast` is a toast that the panel raises.
 * - `toastAnchor` is where toasts show while the console is hidden behind the other tab.
 * - `lookup` answers an agent's lookup_api.
 */
export function ConsoleView({
  onSettings,
  toast,
  onToastAction,
  toastAnchor,
  lookup,
}: {
  onSettings?: (settings: ConsoleSettings) => void;
  toast?: ToastId | null;
  onToastAction?: (id: ToastId) => void;
  toastAnchor?: HTMLElement | null;
  lookup?: (args: LookupArgs) => LookupAnswer;
} = {}) {
  // A ref, because useConsole raises toasts and useToasts needs the settings that useConsole
  // returns.
  const showToast = useRef<(id: ToastId) => void>(() => {});
  const onToast = useCallback((id: ToastId) => showToast.current(id), []);
  // The page resolves the enums, so the page and not the host raises the toast that explains a
  // guess.
  const classes = useInspectorClasses();
  const classesRef = useRef(classes);
  useEffect(() => {
    classesRef.current = classes;
  });
  const onResult = useCallback((result: ExecuteResult, input: string) => {
    const dict = classesRef.current;
    if (!dict) return;
    const guessed =
      hasGuess(result.result, rootScope(result.path, dict), dict, input) ||
      result.logs.some((log) => log.parts.some((part) => hasGuess(part, NO_HINT, dict, input)));
    if (guessed) showToast.current("enum-guessed");
  }, []);
  const {
    agents,
    waiting,
    cancelWait,
    visibleEntries,
    displayFilter,
    running,
    settings,
    setEngine,
    setDisplayFilter,
    persistSettings,
    execute,
    stopWaiting,
    historyPrev,
    historyNext,
    clearDisplay,
    clearInputHistory,
    openPreferences,
  } = useConsole({ onToast, onResult, lookup });
  const toasts = useToasts(settings.hiddenToasts);
  const onSettingsRef = useRef(onSettings);
  useEffect(() => {
    onSettingsRef.current = onSettings;
  });
  useEffect(() => onSettingsRef.current?.(settings), [settings]);
  useEffect(() => {
    showToast.current = toasts.show;
  }, [toasts.show]);
  useEffect(() => {
    if (toast) toasts.show(toast);
  }, [toast, toasts.show]);
  const [draft, setDraft] = useState("");

  function run() {
    execute(draft);
    setDraft("");
  }

  const toggleEngine = useCallback(
    () => setEngine(settings.engine === "uxp" ? "extendscript" : "uxp"),
    [settings.engine, setEngine],
  );

  const chip = "px-gui-lg rounded-lg text-xs leading-4 transition-colors";

  return (
    <div
      className="flex flex-col h-full"
      style={
        {
          "--console-font-size": `${settings.fontSize}px`,
          ...consoleFontStyle(settings),
        } as React.CSSProperties
      }
    >
      <div className="flex items-center gap-gui-sm px-gui-lg py-gui-xs border-b border-border-800 bg-widget-background-600">
        {filterChips.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            title={id === "all" ? "Show both engines" : `Show only ${label} entries`}
            aria-pressed={displayFilter === id}
            onClick={() => setDisplayFilter(id)}
            className={cn(
              chip,
              displayFilter === id
                ? "bg-selected-500 text-accent-400 font-medium"
                : "text-text-700 hover:text-text-500",
            )}
          >
            {label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-gui-sm">
          <button
            type="button"
            title={clearTitle[displayFilter]}
            onClick={() =>
              clearDisplay(displayFilter === "all" ? ["extendscript", "uxp"] : [displayFilter])
            }
            className="flex items-center justify-center w-[1.8em] h-[1.8em] rounded-xs
              text-text-700 hover:text-text-500 hover:bg-widget-background-500 transition-colors"
          >
            <IconClear className="text-base" />
          </button>
          <button
            type="button"
            title="Preferences"
            onClick={openPreferences}
            className="flex items-center justify-center w-[1.8em] h-[1.8em] rounded-xs
              text-text-700 hover:text-text-500 hover:bg-widget-background-500 transition-colors"
          >
            <IconGear className="text-base" />
          </button>
        </div>
      </div>

      <div className="relative flex-1 min-h-0 flex flex-col">
        <CopyMenuProvider maxDepth={maxDepthOf(settings)} onToast={toasts.show}>
          <ConsoleOutput
            entries={visibleEntries}
            showEngineTags={displayFilter === "all"}
            onStopWaiting={stopWaiting}
          />
        </CopyMenuProvider>
        {toasts.current &&
          inPlaceOr(
            toastAnchor,
            <Toast
              toast={toasts.current}
              onClose={toasts.dismiss}
              onHide={() => {
                const id = toasts.current?.id;
                const hidden = settings.hiddenToasts ?? [];
                if (id && !hidden.includes(id)) {
                  persistSettings({ ...settings, hiddenToasts: [...hidden, id] });
                }
              }}
              onAction={
                onToastAction
                  ? () => {
                      const id = toasts.current?.id;
                      toasts.dismiss();
                      if (id) onToastAction(id);
                    }
                  : undefined
              }
            />,
          )}
      </div>

      {waiting && (
        <div
          data-agent-wait={waiting.client}
          className="flex items-center gap-gui-lg px-gui-lg py-gui-xs border-t border-border-800
            bg-widget-background-600 text-sm text-accent-400 font-sans"
        >
          <IconAgent className="text-base shrink-0" />
          <span className="min-w-0 flex-1">
            {waiting.client} is waiting for you to select something in InDesign.
          </span>
          <button
            type="button"
            onClick={cancelWait}
            className="shrink-0 px-gui-lg py-gui-xs rounded-sm text-text-700 hover:text-text-500
              hover:bg-widget-background-500 transition-colors"
          >
            Cancel
          </button>
        </div>
      )}

      <div className="border-t border-border-800 bg-widget-background-600 p-gui-lg flex flex-col gap-gui-md font-sans">
        <div className="flex items-stretch gap-gui-lg">
          <CodeInput
            value={draft}
            onChange={setDraft}
            onRun={run}
            onHistoryPrev={historyPrev}
            onHistoryNext={historyNext}
          />
          <button
            type="button"
            onClick={run}
            disabled={running || !draft.trim()}
            title="Enter runs · Shift+Enter new line"
            className="bg-accent-600 hover:bg-accent-hover-600 text-on-accent-500 text-md font-medium
              px-gui-xl rounded-sm transition-colors disabled:opacity-40 shrink-0"
          >
            Run ⏎
          </button>
        </div>
      </div>

      <StatusBar
        settings={settings}
        agents={agents}
        onToggleEngine={toggleEngine}
        onPersist={persistSettings}
        onClearHistory={clearInputHistory}
      />
    </div>
  );
}

/** A tab switch moves the toast, which mounts it again, so its time starts over. */
function inPlaceOr(anchor: HTMLElement | null | undefined, node: React.ReactElement) {
  return anchor ? createPortal(node, anchor) : node;
}
