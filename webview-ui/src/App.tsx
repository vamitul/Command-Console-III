import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LookupArgs } from "../../types/agent-link";
import { lookupApi } from "./agents/lookup";
import { notifySelection } from "./agents/selection";
import { cn } from "@/lib/utils";
import { bridge } from "./utils/bridge";
import { DEFAULT_INSPECTOR_SETTINGS, guarded, isUiTheme } from "../../types/guards";
import type { InspectorSettings, ToastId } from "../../types/messages";
import { ConsoleView } from "./views/ConsoleView";
import { InspectorLinksProvider } from "./components/console/InspectorLink";
import { DictionaryOverlay } from "./components/inspector/DictionaryOverlay";
import { InspectorView, START_CLASS } from "./components/inspector/InspectorView";
import { Signature } from "./components/Signature";
import { useHistory, type Location } from "./components/inspector/model";
import { useDictionary } from "./hooks/useDictionary";
import { applyContrast } from "./utils/contrast";
import { toTelemetryView, type TelemetryView } from "../../types/telemetry-protocol";
import { FirstRunForm, linkVia, NoticeBanner } from "./components/telemetry/ConsentForm";

type View = "console" | "inspector";

const tabs: { id: View; label: string }[] = [
  { id: "console", label: "Console" },
  { id: "inspector", label: "Inspector" },
];

const openPreferences = () => bridge.sendToClient("OPEN_PREFERENCES");

const usageLink = linkVia((link) => bridge.sendToClient("TELEMETRY_OPEN", { link }));

export default function App() {
  const [view, setView] = useState<View>("console");
  // The Inspector mounts at its first visit, because its model of the dictionary is costly
  // (CC3-T67).
  const [inspectorOpened, setInspectorOpened] = useState(false);
  useEffect(() => {
    if (view === "inspector") setInspectorOpened(true);
  }, [view]);
  const [selection, setSelection] = useState<string | null>(null);
  // Null until the host answers, and in a build that reports no usage data.
  const [usage, setUsage] = useState<TelemetryView | null>(null);
  const [inspectorSettings, setInspectorSettings] = useState<InspectorSettings>(
    DEFAULT_INSPECTOR_SETTINGS,
  );
  // Must come before the effect that sends PANEL_READY, so that its receivers are listening
  // (CC3-T66).
  const dictionary = useDictionary();
  // A ref, so that a dictionary status does not render the console again.
  const dictionaryRef = useRef(dictionary);
  useEffect(() => {
    dictionaryRef.current = dictionary;
  });
  const lookup = useCallback((args: LookupArgs) => lookupApi(dictionaryRef.current, args), []);
  // The panel tests read the class count from the body.
  const read = dictionary.dictionary;
  useEffect(() => {
    if (read === null) delete document.body.dataset.dictionaryClasses;
    else document.body.dataset.dictionaryClasses = String(read.classes.length);
  }, [read]);
  // Kept here, because a console link can add to it before the Inspector has mounted.
  const nav = useHistory({ cls: START_CLASS });
  const go = nav.go;
  const loc = nav.loc;
  useEffect(() => {
    if (view === "inspector")
      bridge.sendToClient("TELEMETRY_COUNT", { feature: "inspector_pages" });
  }, [view, loc]);
  const openInInspector = useCallback(
    (loc: Location) => {
      go(loc);
      setView("inspector");
    },
    [go],
  );
  const links = useMemo(
    () =>
      read === null
        ? null
        : { classes: new Map(read.classes.map((c) => [c.name, c])), open: openInInspector },
    [read, openInInspector],
  );
  // Offered once per page load, so the user chooses when a generation interrupts them.
  const status = dictionary.status;
  const [staleToast, setStaleToast] = useState<ToastId | null>(null);
  useEffect(() => {
    if (status?.state === "ready" && status.stale) setStaleToast("dictionary-stale");
  }, [status]);
  const regenerate = dictionary.regenerate;
  const onToastAction = useCallback(
    (id: ToastId) => {
      if (id === "dictionary-stale") regenerate();
    },
    [regenerate],
  );
  // While the dictionary overlay shows, the panel under it takes no focus or input.
  const [overlay, setOverlay] = useState(false);
  const [inspectorAnchor, setInspectorAnchor] = useState<HTMLElement | null>(null);
  const toastAnchor = view === "inspector" ? inspectorAnchor : null;
  // Memoised, so that a move in the Inspector's history does not render the console.
  const consoleView = useMemo(
    () => (
      <InspectorLinksProvider value={links}>
        <ConsoleView
          onSettings={(s) => {
            setInspectorSettings(s.inspector ?? DEFAULT_INSPECTOR_SETTINGS);
            applyContrast(s.contrast);
          }}
          toast={staleToast}
          onToastAction={onToastAction}
          toastAnchor={toastAnchor}
          lookup={lookup}
        />
      </InspectorLinksProvider>
    ),
    [links, staleToast, onToastAction, toastAnchor, lookup],
  );

  useEffect(() => {
    // A label that is not a string would crash the render, and an unknown theme would leave every
    // token undefined.
    bridge.registerReceiver(
      "SELECTION_CHANGED",
      guarded("SELECTION_CHANGED", (label: unknown) => {
        const checked = typeof label === "string" ? label : null;
        setSelection(checked);
        // An agent's wait_for_selection needs every event, even when the label is the same
        // (CC3-T101).
        notifySelection(checked);
      }),
    );
    bridge.registerReceiver(
      "THEME_CHANGED",
      guarded("THEME_CHANGED", (theme: unknown) => {
        if (isUiTheme(theme)) document.body.dataset.theme = theme;
        else console.warn("[cc3] Ignored unknown theme:", theme);
      }),
    );
    bridge.registerReceiver(
      "TELEMETRY_STATE",
      guarded("TELEMETRY_STATE", (payload: unknown) => setUsage(toTelemetryView(payload))),
    );
    // The host's messages at loadstop arrive before this effect, so ask for them now.
    bridge.sendToClient("PANEL_READY");
    return () => {
      bridge.unregisterReceiver("SELECTION_CHANGED");
      bridge.unregisterReceiver("THEME_CHANGED");
      bridge.unregisterReceiver("TELEMETRY_STATE");
    };
  }, []);

  return (
    <div className="flex flex-col h-screen bg-panel-background-500 text-text-500 font-sans">
      {usage?.notice != null && (
        <NoticeBanner
          code={usage.notice}
          onDismiss={() => bridge.sendToClient("TELEMETRY_NOTICE_SEEN")}
          link={usageLink}
        />
      )}
      <nav
        inert={overlay}
        className="flex items-center border-b border-border-800 px-gui-lg gap-gui-md"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-current={view === tab.id ? "page" : undefined}
            className={cn(
              "px-gui-xl py-gui-md text-sm border-b-2 -mb-px transition-colors",
              view === tab.id
                ? "border-accent-500 text-text-500"
                : "border-transparent text-text-600 hover:text-text-500",
            )}
            onClick={() => setView(tab.id)}
          >
            {tab.label}
          </button>
        ))}
        <span className="ml-auto text-xs text-text-700" title="Current InDesign selection">
          {selection ?? "no selection"}
        </span>
      </nav>

      <main inert={overlay} className="relative flex-1 min-h-0">
        <div {...shown(view === "console")}>{consoleView}</div>
        <div {...shown(view === "inspector")}>
          {(inspectorOpened || view === "inspector") && (
            <InspectorView
              dictionary={dictionary.dictionary}
              settings={inspectorSettings}
              status={dictionary.status}
              readError={dictionary.readError}
              onRetry={dictionary.retry}
              onRegenerate={dictionary.regenerate}
              onPreferences={openPreferences}
              nav={nav}
              toastAnchor={setInspectorAnchor}
            />
          )}
        </div>
      </main>
      <Signature />
      <DictionaryOverlay
        status={dictionary.status}
        readError={dictionary.readError}
        onRetry={dictionary.retry}
        onRegenerate={dictionary.regenerate}
        onShown={setOverlay}
      />
      {usage?.ask && (
        <FirstRunForm
          view={usage}
          onAnswer={(choice) => bridge.sendToClient("TELEMETRY_ANSWER", choice)}
          link={usageLink}
        />
      )}
    </div>
  );
}

/**
 * Both views stay mounted, so a switch keeps the console's output and the Inspector's place
 * (CC3-T67). The hidden one is `invisible`, because display:none loses its scroll position.
 */
function shown(on: boolean) {
  return {
    className: cn("absolute inset-0", !on && "invisible"),
    inert: !on,
    "aria-hidden": !on || undefined,
  };
}
