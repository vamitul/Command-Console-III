import { useCallback, useRef, useState } from "react";
import { useDismiss } from "../../hooks/useDismiss";
import { cn } from "@/lib/utils";
import {
  IconAgent,
  IconClear,
  IconEngineEs,
  IconEngineUxp,
  IconMinus,
  IconPlus,
  IconType,
  IconUndo,
  IconZap,
} from "./icons";
import { FONT_RANGE } from "../prefs/ranges";
import type { ConsoleEngine, ConsoleSettings } from "../../../../types/messages";

const engineLabels: Record<ConsoleEngine, string> = {
  extendscript: "ExtendScript",
  uxp: "UXP",
};
const engineColor: Record<ConsoleEngine, string> = {
  extendscript: "text-engine-es-500",
  uxp: "text-engine-uxp-500",
};

export function StatusBar({
  settings,
  agents = [],
  onToggleEngine,
  onPersist,
  onClearHistory,
}: {
  settings: ConsoleSettings;
  agents?: { helperId: string; client: string }[];
  onToggleEngine: () => void;
  onPersist: (next: ConsoleSettings) => void;
  onClearHistory: () => void;
}) {
  const [fontOpen, setFontOpen] = useState(false);
  const fontRef = useRef<HTMLDivElement>(null);
  useDismiss(
    fontOpen,
    fontRef,
    useCallback(() => setFontOpen(false), []),
  );
  const setFont = (fontSize: number) =>
    onPersist({
      ...settings,
      fontSize: Math.min(FONT_RANGE.max, Math.max(FONT_RANGE.min, fontSize)),
    });

  const item =
    "flex items-center gap-[0.4em] px-gui-lg py-gui-xs hover:bg-widget-background-500 hover:text-text-500 transition-colors";
  const stepper =
    "w-6 h-6 flex items-center justify-center rounded-xs hover:bg-widget-background-500 hover:text-text-500";

  return (
    <div className="flex items-center bg-widget-background-600 border-t border-border-800 text-sm text-text-600 select-none">
      <button
        type="button"
        title="Switch engine"
        data-engine={settings.engine}
        onClick={onToggleEngine}
        className={cn(
          "flex items-center gap-[0.4em] px-gui-2xl py-gui-xs transition-colors",
          "w-[10em] shrink-0 justify-start font-medium text-sm",
          "bg-engine-button-500 hover:bg-engine-button-hover-500",
          engineColor[settings.engine],
        )}
      >
        {settings.engine === "uxp" ? (
          <IconEngineUxp className="text-base" data-icon="uxp" />
        ) : (
          <IconEngineEs className="text-base" data-icon="extendscript" />
        )}
        {engineLabels[settings.engine]}
      </button>

      {agents.length > 0 && (
        <span
          data-agents={agents.length}
          title={`AI agents linked: ${agents.map((a) => a.client).join(", ")}`}
          className="flex items-center gap-[0.4em] px-gui-lg py-gui-xs text-accent-400 min-w-0"
        >
          <IconAgent className="text-base shrink-0" />
          <span className="truncate">
            {agents.length === 1 ? agents[0]!.client : `${agents.length} agents`}
          </span>
        </span>
      )}

      <div className="ml-auto flex items-center">
        <button
          type="button"
          title={
            settings.transpileBypass
              ? "Babel transpile is OFF (raw ES3) — click to enable"
              : "Babel transpile is ON — click to bypass"
          }
          onClick={() => onPersist({ ...settings, transpileBypass: !settings.transpileBypass })}
          className={cn(item, !settings.transpileBypass && "text-accent-400")}
        >
          <IconZap className="text-base" />
          Babel {settings.transpileBypass ? "off" : "on"}
        </button>
        <button
          type="button"
          title={
            settings.undoPerCommand
              ? "One undo step per command — click for default undo"
              : "Default per-operation undo — click for one step per command"
          }
          onClick={() => onPersist({ ...settings, undoPerCommand: !settings.undoPerCommand })}
          className={cn(item, settings.undoPerCommand && "text-accent-400")}
        >
          <IconUndo className="text-base" />
          Undo {settings.undoPerCommand ? "command" : "default"}
        </button>
        <div className="relative" ref={fontRef}>
          <button
            type="button"
            title="Console font size"
            onClick={() => setFontOpen((v) => !v)}
            className={cn(item, fontOpen && "bg-widget-background-500 text-text-500")}
          >
            <IconType className="text-base" />
            {settings.fontSize}px
          </button>
          {fontOpen && (
            <div
              className="absolute bottom-full right-0 mb-gui-sm flex items-center gap-gui-sm
                bg-widget-background-600 border border-widget-border-500 rounded-sm p-gui-md shadow-lg z-10"
            >
              <button
                type="button"
                title="Decrease"
                className={stepper}
                onClick={() => setFont(settings.fontSize - 1)}
              >
                <IconMinus className="text-base" />
              </button>
              <span className="text-text-500 tabular-nums w-[2.4em] text-center">
                {settings.fontSize}
              </span>
              <button
                type="button"
                title="Increase"
                className={stepper}
                onClick={() => setFont(settings.fontSize + 1)}
              >
                <IconPlus className="text-base" />
              </button>
              <button
                type="button"
                title={`Reset to ${FONT_RANGE.default}px`}
                className="h-6 px-gui-lg flex items-center rounded-xs hover:bg-widget-background-500 hover:text-text-500"
                onClick={() => {
                  setFont(FONT_RANGE.default);
                  setFontOpen(false);
                }}
              >
                reset
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          title="Clear the input history (:history clear)"
          onClick={onClearHistory}
          className={cn(item, "max-[420px]:hidden")}
        >
          <IconClear className="text-base" />
          Clear history
        </button>
      </div>
    </div>
  );
}
