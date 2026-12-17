import { useCallback, useEffect, useRef, useState } from "react";
import { bridge } from "../utils/bridge";
import {
  guarded,
  isObject,
  isPrefsCategory,
  isUiTheme,
  DEFAULT_SETTINGS,
  mergeSettings,
  toDictionaryStatus,
} from "../../../types/guards";
import type {
  ConsoleEngine,
  ConsoleSettings,
  DictionaryStatusMessage,
  PrefsCategory,
} from "../../../types/messages";
import { PreferencesForm, type FileDone } from "../components/prefs/PreferencesForm";
import {
  toTelemetryChoice,
  toTelemetryView,
  type TelemetryChoice,
  type TelemetryView,
} from "../../../types/telemetry-protocol";

function usageOf(view: unknown, draft: unknown) {
  const v = toTelemetryView(view);
  if (v === null) return null;
  const back = toTelemetryChoice(draft);
  return {
    view: v,
    draft: back ?? v.choice ?? { share: false, fields: [] },
    edited: back !== null,
  };
}

/** The root of `prefs.html`, which loads the same bundle as the panel. */
export function PreferencesView() {
  const [init, setInit] = useState<{
    settings: ConsoleSettings;
    category: PrefsCategory;
    dictionary: DictionaryStatusMessage | null;
    usage: { view: TelemetryView; draft: TelemetryChoice; edited: boolean } | null;
  } | null>(null);
  // StrictMode mounts twice and so asks twice. The second answer must not reset an edit.
  const initialised = useRef(false);
  // The Load or Save that waits for PREFS_FILE_DONE. The form's `filing` allows only one at a time.
  const pendingFile = useRef<{ engine: ConsoleEngine; resolve: (d: FileDone) => void } | null>(
    null,
  );

  useEffect(() => {
    bridge.registerReceiver(
      "THEME_CHANGED",
      guarded("THEME_CHANGED", (theme: unknown) => {
        if (isUiTheme(theme)) document.body.dataset.theme = theme;
        else console.warn("[cc3] Ignored unknown theme:", theme);
      }),
    );
    bridge.registerReceiver(
      "PREFS_INIT",
      guarded("PREFS_INIT", (payload: unknown) => {
        if (initialised.current) return;
        if (!isObject(payload)) {
          console.warn("[cc3] Ignored malformed PREFS_INIT:", payload);
          return;
        }
        initialised.current = true;
        setInit({
          // Repaired field by field, so one bad field does not lose the others.
          settings: mergeSettings(DEFAULT_SETTINGS, payload.settings),
          category: isPrefsCategory(payload.category) ? payload.category : "general",
          // A malformed status becomes null, and the page shows no line for it.
          dictionary: toDictionaryStatus(payload.dictionary),
          usage: usageOf(payload.telemetry, payload.telemetryDraft),
        });
      }),
    );
    bridge.registerReceiver(
      "PREFS_FILE_DONE",
      guarded("PREFS_FILE_DONE", (payload: unknown) => {
        const pending = pendingFile.current;
        if (!pending || !isObject(payload) || payload.engine !== pending.engine) {
          console.warn("[cc3] Ignored PREFS_FILE_DONE:", payload);
          return;
        }
        pendingFile.current = null;
        pending.resolve({
          ...(typeof payload.text === "string" ? { text: payload.text } : {}),
          ...(typeof payload.notice === "string" && payload.notice !== ""
            ? { notice: payload.notice }
            : {}),
        });
      }),
    );
    // After the receivers exist, or the host's answer could be lost.
    bridge.sendToClient("PREFS_READY");
    return () => {
      bridge.unregisterReceiver("THEME_CHANGED");
      bridge.unregisterReceiver("PREFS_INIT");
      bridge.unregisterReceiver("PREFS_FILE_DONE");
    };
  }, []);

  const onOk = useCallback(
    (settings: ConsoleSettings, category: PrefsCategory, telemetry?: TelemetryChoice) =>
      bridge.sendToClient("PREFS_COMMIT", {
        settings,
        category,
        ...(telemetry ? { telemetry } : {}),
      }),
    [],
  );
  const onCancel = useCallback(
    (category: PrefsCategory) => bridge.sendToClient("PREFS_CANCEL", { category }),
    [],
  );

  const onFile = useCallback(
    (kind: "load" | "save", engine: ConsoleEngine, text: string) =>
      new Promise<FileDone>((resolve) => {
        pendingFile.current = { engine, resolve };
        if (kind === "load") bridge.sendToClient("PREFS_LOAD_INIT", { engine });
        else bridge.sendToClient("PREFS_SAVE_INIT", { engine, text });
      }),
    [],
  );

  const onRegenerate = useCallback(
    (settings: ConsoleSettings, category: PrefsCategory, telemetry?: TelemetryChoice) =>
      bridge.sendToClient("PREFS_REGENERATE", {
        settings,
        category,
        ...(telemetry ? { telemetry } : {}),
      }),
    [],
  );

  // No loading text while the host has not answered.
  if (!init) return <div className="h-screen bg-panel-background-500" />;
  return (
    <PreferencesForm
      initial={init.settings}
      category={init.category}
      onOk={onOk}
      onCancel={onCancel}
      onFile={onFile}
      dictionary={init.dictionary}
      onRegenerate={onRegenerate}
      usage={
        init.usage && {
          ...init.usage,
          open: (link) => bridge.sendToClient("TELEMETRY_OPEN", { link }),
        }
      }
    />
  );
}
