import { app, Application, ZoomOptions } from "indesign";
import { CommHostBridge } from "./comm-bridge";
import type {
  AgentTool,
  AgentToolArgs,
  ExecuteRequest,
  ExecuteResult,
  ID_to_UI,
  UI_to_ID,
  UiTheme,
} from "../types/messages";
import {
  agentCallId,
  agentsAllowed,
  errorMessage,
  executeRequestProblem,
  failedResult,
  guarded,
  isAgentHighlightArgs,
  isAgentInspectArgs,
  isAgentOutlineArgs,
  isAgentRenderArgs,
  isClearDisplay,
  isDictionaryRequest,
  isEngine,
  maxDepthOf,
  requestIdOf,
  settingsProblem,
} from "../types/guards";
import { answerProbeRequest, answerProbeUpload } from "../types/probe";
import { executeCommand } from "./console/executor";
import { openExternal, WEBSITE_URL } from "./external";
import {
  abandonRun,
  runHighlight,
  runInspect,
  runOutline,
  runRender,
  runSandboxClose,
  runSandboxOpen,
  runScript,
} from "./console/run-script";
import { getStateStore, useInitFolder } from "./console/state-store";
import { openPreferences, sendThemeToPreferences } from "./preferences/dialog";
import { prefsFiles } from "./preferences/files";
import {
  answerDictionaryRequest,
  getDictionaryStore,
  isDictionaryBusy,
  statusMessage,
} from "./inspector/host";
import {
  isTelemetryLink,
  toTelemetryChoice,
  type TelemetryChoice,
} from "../types/telemetry-protocol";
import { LINK_URL } from "./telemetry/texts";
import { AGENT_RUN_FEATURE, getUsage, INSPECTOR_PAGE_FEATURE, runFeature } from "./usage";
import pack from "../package.json";
import { documentsState } from "./agents/doc-state";
import { getContext } from "./agents/context";
import { inspect } from "./agents/inspect";
import { render } from "./agents/render";
import { outline } from "./agents/outline";
import { fitWindow, highlight, type Zoom } from "./agents/highlight";
import { AgentScanner } from "./agents/scanner";
import { getDataFolder, majorVersion } from "./console/data-folder";

/** False only in the release build. */
declare const __CC3_PROBE__: boolean;

type HostBridge = CommHostBridge<UI_to_ID, ID_to_UI>;

/**
 * Read from the brightness preference, because InDesign 2026 does not report the 'lightest' theme
 * by name.
 */
export function getRealColorTheme(): UiTheme {
  const brightness: unknown = app.generalPreferences?.uiBrightnessPreference;
  if (typeof brightness !== "number" || Number.isNaN(brightness)) {
    console.warn("Unknown theme: " + String(brightness));
    return "dark";
  }
  if (brightness <= 0) return "darkest";
  if (brightness <= 0.5) return "dark";
  if (brightness < 1.0) return "light";
  return "lightest";
}

/** With no document open, `app.selection` itself throws in UXP. */
export function extractSelectionLabel(): string | null {
  if (!app.documents || app.documents.length === 0) return null;
  const selection = app.selection;
  if (!selection || selection.length === 0) return null;
  const sel = selection[0];
  if (!sel || !sel.isValid) return null;
  return sel.constructor?.name ?? "Object";
}

/** Answers a malformed request, so the UI's entry does not wait forever. */
function failedFor(requestId: string, engine: unknown, message: string): ExecuteResult {
  return failedResult(requestId, isEngine(engine) ? engine : "extendscript", message);
}

/**
 * The webview can load more than once (a reload, a hide/show cycle). The bridge is made once per
 * webview element. The InDesign listeners are added once and always send through the current bridge.
 */
let current: { webview: Element; bridge: HostBridge } | null = null;
let hostListenersAdded = false;
/** The request id of the UXP run in flight, the only one STOP_WAITING can abandon. */
let uxpRunInFlight: string | null = null;

let lastTheme: UiTheme | null = null;

/** The menu area of every Preferences action. */
export const PREFERENCES_AREA = "Edit Menu:Preferences";
/** Listened to by id as well, in case the area has another name on another platform or locale. */
export const THEME_ACTION_IDS = [39169, 91232, 149001] as const;

const checkTheme = guarded("theme check", () => {
  if (getRealColorTheme() !== lastTheme) sendTheme();
});

const sendTheme = guarded("THEME_CHANGED", () => {
  const theme = getRealColorTheme();
  lastTheme = theme;
  current?.bridge.sendToClient("THEME_CHANGED", theme);
  sendThemeToPreferences(theme);
});

const sendSelection = guarded("SELECTION_CHANGED", () => {
  current?.bridge.sendToClient("SELECTION_CHANGED", extractSelectionLabel());
});

let selectionPending = false;

/**
 * InDesign can fire this event inside a synchronous ExtendScript `app.doScript`. Reading the
 * selection and posting from there stalls every later host → page message, so both wait for the
 * next tick.
 */
const onSelectionChanged = guarded("AFTER_SELECTION_CHANGED", () => {
  if (selectionPending) return;
  selectionPending = true;
  setTimeout(() => {
    selectionPending = false;
    sendSelection();
  }, 0);
});

const dictionary = () =>
  getDictionaryStore(
    guarded("DICTIONARY_STATUS", (message) => {
      current?.bridge.sendToClient("DICTIONARY_STATUS", message);
    }),
  );

/** Sends null when this build reports no usage data. */
const sendUsage = guarded("TELEMETRY_STATE", () => {
  current?.bridge.sendToClient("TELEMETRY_STATE", getUsage()?.view() ?? null);
});

export const AGENTS_OFF =
  "Agents are not allowed in this InDesign: turn on Preferences › AI agents › Allow agents.";

/** Made once per plugin lifetime. It checks Allow agents at each refresh. */
let scanner: AgentScanner | null = null;
function agentScanner(): AgentScanner {
  scanner ??= new AgentScanner({
    folder: getDataFolder,
    allowed: () => agentsAllowed(getStateStore().getSettings()),
    send: guarded("AGENT_HELPERS", (helpers) => {
      const appVersion: unknown = app.version;
      const major = majorVersion(appVersion);
      if (major === null || typeof appVersion !== "string") return;
      current?.bridge.sendToClient("AGENT_HELPERS", {
        panel: { year: major + 2005, appVersion, major, cc3Version: pack.version },
        helpers,
      });
    }),
  });
  return scanner;
}
const refreshAgents = guarded("agent scan", (force?: boolean) => agentScanner().refresh(force));

/** How often a running plugin closes a finished day and sends what waits. */
const USAGE_TICK_MS = 60 * 60 * 1000;

/** The dictionary holds the engine while it is checked or generated. */
export const DICTIONARY_BUSY =
  "The scripting dictionary is being read. Run the command again when it is done.";

interface HostTool<T extends AgentTool> {
  accepts: (args: unknown) => args is AgentToolArgs[T];
  answer: (args: AgentToolArgs[T]) => Promise<AgentAnswer>;
}
type AgentAnswer = { value: object } | { error: string };
const unwrapped = (answer: object, key: string): AgentAnswer =>
  "error" in answer
    ? { error: String(answer.error) }
    : { value: (answer as Record<string, object>)[key]! };
const hostTool = <T extends AgentTool>(tool: HostTool<T>) => tool as unknown as HostTool<AgentTool>;

/** A new tool needs a row here and one on the page (webview-ui/src/agents/queue.ts). */
const AGENT_TOOLS: Record<AgentTool, HostTool<AgentTool>> = {
  get_context: hostTool<"get_context">({
    accepts: (_args): _args is AgentToolArgs["get_context"] => true,
    answer: async () => ({
      value: await getContext(app, getStateStore().getSettings(), pack.version),
    }),
  }),
  inspect: hostTool<"inspect">({
    accepts: isAgentInspectArgs,
    answer: async (args) => unwrapped(await inspect(args, runInspect), "inspection"),
  }),
  render: hostTool<"render">({
    accepts: isAgentRenderArgs,
    answer: async (args) => unwrapped(await render(args, runRender), "render"),
  }),
  highlight: hostTool<"highlight">({
    accepts: isAgentHighlightArgs,
    answer: async (args) => {
      const zoom: Zoom = (h, fit) =>
        fitWindow(app, { page: ZoomOptions.FIT_PAGE, spread: ZoomOptions.FIT_SPREAD }, h, fit);
      return unwrapped(await highlight(args, runHighlight, zoom), "highlight");
    },
  }),
  outline: hostTool<"outline">({
    accepts: isAgentOutlineArgs,
    answer: async (args) => unwrapped(await outline(args, runOutline), "outline"),
  }),
};

/** The page holds its queue until a call is answered, so a malformed call with an id gets an answer. */
const answerAgentCall = guarded("AGENT_CALL", async (payload: unknown, bridge: HostBridge) => {
  const callId = agentCallId(payload);
  const send = (message: ID_to_UI["AGENT_ANSWER"]) => bridge.sendToClient("AGENT_ANSWER", message);
  if (callId === null) {
    console.warn("[cc3] Ignored malformed AGENT_CALL:", payload);
    return;
  }
  const { tool, args } = payload as { tool?: unknown; args?: unknown };
  const row =
    typeof tool === "string" && Object.prototype.hasOwnProperty.call(AGENT_TOOLS, tool)
      ? AGENT_TOOLS[tool as AgentTool]
      : undefined;
  if (row === undefined) {
    console.warn("[cc3] Ignored AGENT_CALL with an unknown tool:", payload);
    send({ callId, error: "unknown agent tool" });
    return;
  }
  if (!row.accepts(args)) {
    console.warn("[cc3] Ignored malformed AGENT_CALL:", payload);
    send({ callId, error: `malformed ${String(tool)} request` });
    return;
  }
  if (!agentsAllowed(getStateStore().getSettings())) {
    send({ callId, error: AGENTS_OFF });
    return;
  }
  try {
    send({ callId, ...(await row.answer(args)) });
  } catch (e) {
    send({ callId, error: errorMessage(e) });
  }
});

function registerReceivers(bridge: HostBridge) {
  bridge.registerReceiver(
    "PING",
    guarded("PING", () => {
      bridge.sendToClient("PONG", `Hello from InDesign at ${new Date().toISOString()}`);
    }),
  );

  bridge.registerReceiver(
    "EXECUTE",
    guarded("EXECUTE", async (payload: unknown) => {
      const problem = executeRequestProblem(payload);
      if (problem !== null) {
        const requestId = requestIdOf(payload);
        const message = `Malformed EXECUTE request: ${problem}`;
        console.warn(`[cc3] ${message}`);
        if (requestId !== null) {
          const engine = (payload as { engine?: unknown }).engine;
          bridge.sendToClient("EXEC_RESULT", failedFor(requestId, engine, message));
        }
        return;
      }
      const req = payload as ExecuteRequest;
      // Allow agents is checked at each run. A refused run is not recorded.
      if (req.origin !== undefined && !agentsAllowed(getStateStore().getSettings())) {
        bridge.sendToClient("EXEC_RESULT", failedResult(req.requestId, req.engine, AGENTS_OFF));
        return;
      }
      // A command must not run between two engine calls of the dictionary. It did not run,
      // so it is not recorded.
      if (isDictionaryBusy()) {
        bridge.sendToClient(
          "EXEC_RESULT",
          failedResult(req.requestId, req.engine, DICTIONARY_BUSY),
        );
        return;
      }
      // Counted when accepted, whatever the run returns. Without consent count() does nothing.
      guarded("usage count", () => {
        getUsage()?.count(runFeature(req.engine));
        if (req.origin !== undefined) getUsage()?.count(AGENT_RUN_FEATURE);
      })();
      let result: ExecuteResult;
      try {
        const store = getStateStore();
        // Recorded before the run, so a command that crashes InDesign is still there after a restart.
        // Only the user's own code goes into the input history, never an agent's.
        store.recordEntry(
          {
            requestId: req.requestId,
            engine: req.engine,
            input: req.input,
            timestamp: Date.now(),
            ...(req.origin
              ? {
                  origin: {
                    kind: "agent",
                    client: req.origin.client,
                    ...(req.sandbox ? { sandbox: true } : {}),
                  },
                }
              : {}),
          },
          req.origin === undefined,
        );
        // A second request, which will be refused as busy, must not take over the run in flight.
        if (req.engine === "uxp" && uxpRunInFlight === null) uxpRunInFlight = req.requestId;
        result = await executeCommand(req, {
          run: runScript,
          getInitScript: (engine) => store.getInitScript(engine),
          getUndoPerCommand: () => store.getSettings().undoPerCommand,
          getMaxDepth: () => maxDepthOf(store.getSettings()),
          onLog: guarded("EXEC_LOG", (requestId: string, log) =>
            bridge.sendToClient("EXEC_LOG", { requestId, log }),
          ),
          sandbox: { open: runSandboxOpen, render: runRender, close: runSandboxClose },
          documentState: () => documentsState(app as never),
        });
      } catch (e) {
        result = failedResult(req.requestId, req.engine, errorMessage(e));
      } finally {
        if (uxpRunInFlight === req.requestId) uxpRunInFlight = null;
      }
      // Answer before persisting: the UI's entry must not hang on a failed write.
      bridge.sendToClient("EXEC_RESULT", result);
      // The run may have set the brightness, and very light → light fires no event.
      checkTheme();
      getStateStore().recordResult(result);
    }),
  );

  bridge.registerReceiver(
    "STOP_WAITING",
    guarded("STOP_WAITING", (payload: unknown) => {
      const requestId = (payload as { requestId?: unknown } | null)?.requestId;
      if (typeof requestId !== "string" || requestId === "") {
        console.warn("[cc3] Ignored malformed STOP_WAITING:", payload);
        return;
      }
      if (requestId === uxpRunInFlight) abandonRun();
    }),
  );

  bridge.registerReceiver(
    "PERSIST_SETTINGS",
    guarded("PERSIST_SETTINGS", (settings: unknown) => {
      const problem = settingsProblem(settings);
      if (problem !== null) {
        console.warn(`[cc3] Ignored malformed PERSIST_SETTINGS: ${problem}`);
        return;
      }
      getStateStore().updateSettings(settings as UI_to_ID["PERSIST_SETTINGS"]);
      refreshAgents();
    }),
  );

  bridge.registerReceiver("AGENT_CALL", (payload: unknown) => answerAgentCall(payload, bridge));

  bridge.registerReceiver(
    "OPEN_PREFERENCES",
    guarded("OPEN_PREFERENCES", () => {
      const store = getStateStore();
      openPreferences({
        getSettings: () => store.getSettings(),
        updateSettings: (next) => store.updateSettings(next),
        readInitScripts: () => store.readInitScripts(),
        setInitScript: (engine, text) => store.setInitScript(engine, text),
        getTheme: getRealColorTheme,
        settingsChanged: (next) => {
          bridge.sendToClient("SETTINGS_CHANGED", next);
          refreshAgents();
        },
        files: prefsFiles,
        getDictionary: () => {
          const { store: dict, folder } = dictionary();
          const status = dict.status();
          return status === null ? null : statusMessage(status, folder);
        },
        regenerateDictionary: () => dictionary().store.ensure(true),
        getTelemetry: () => getUsage()?.view() ?? null,
        openTelemetryLink: (link) => openExternal(LINK_URL[link]),
        changeTelemetry: guarded("usage change", (choice: TelemetryChoice) =>
          getUsage()?.change(choice),
        ),
      });
    }),
  );

  // Always the host's own URL, whatever the message carries.
  bridge.registerReceiver(
    "OPEN_WEBSITE",
    guarded("OPEN_WEBSITE", () => openExternal(WEBSITE_URL)),
  );

  // Messages sent at loadstop arrive before the page listens, so the page asks.
  bridge.registerReceiver(
    "PANEL_READY",
    guarded("PANEL_READY", () => {
      bridge.sendToClient("THEME_CHANGED", getRealColorTheme());
      bridge.sendToClient("SELECTION_CHANGED", extractSelectionLabel());
      bridge.sendToClient("TELEMETRY_STATE", getUsage()?.view() ?? null);
      // Sent even when unchanged: a reloaded page knows no helpers.
      refreshAgents(true);
      // The first page of the plugin's life starts the dictionary check.
      const { store, folder } = dictionary();
      answerDictionaryRequest(store, folder, "status", (m) =>
        bridge.sendToClient("DICTIONARY_STATUS", m),
      );
    }),
  );

  bridge.registerReceiver(
    "DICTIONARY_REQUEST",
    guarded("DICTIONARY_REQUEST", (payload: unknown) => {
      if (!isDictionaryRequest(payload)) {
        console.warn("[cc3] Ignored malformed DICTIONARY_REQUEST:", payload);
        return;
      }
      const { store, folder } = dictionary();
      answerDictionaryRequest(store, folder, payload.action, (m) =>
        bridge.sendToClient("DICTIONARY_STATUS", m),
      );
    }),
  );

  // For a page that could not fetch the cache file.
  bridge.registerReceiver(
    "DICTIONARY_DATA_REQUEST",
    guarded("DICTIONARY_DATA_REQUEST", () => {
      bridge.sendToClient("DICTIONARY_DATA", { text: dictionary().store.readCache() });
    }),
  );

  bridge.registerReceiver(
    "RESTORE_STATE",
    guarded("RESTORE_STATE", () => {
      bridge.sendToClient("STATE_RESTORED", getStateStore().getState());
    }),
  );

  bridge.registerReceiver(
    "CLEAR_DISPLAY",
    guarded("CLEAR_DISPLAY", (payload: unknown) => {
      // A malformed scope clears nothing — never everything.
      if (!isClearDisplay(payload)) {
        console.warn("[cc3] Ignored malformed CLEAR_DISPLAY:", payload);
        return;
      }
      getStateStore().clearEntries(payload.engines);
    }),
  );

  bridge.registerReceiver(
    "CLEAR_INPUT_HISTORY",
    guarded("CLEAR_INPUT_HISTORY", () => {
      getStateStore().clearHistory();
    }),
  );

  // The answer to the first-run usage-data form.
  bridge.registerReceiver(
    "TELEMETRY_ANSWER",
    guarded("TELEMETRY_ANSWER", async (payload: unknown) => {
      const choice = toTelemetryChoice(payload);
      if (choice === null) {
        console.warn("[cc3] Ignored malformed TELEMETRY_ANSWER:", payload);
        return;
      }
      await getUsage()?.answer(choice);
    }),
  );

  // The page can count only this feature.
  bridge.registerReceiver(
    "TELEMETRY_COUNT",
    guarded("TELEMETRY_COUNT", (payload: unknown) => {
      const feature = (payload as { feature?: unknown } | null)?.feature;
      if (feature !== INSPECTOR_PAGE_FEATURE) return;
      getUsage()?.count(feature);
    }),
  );

  // The page names a link. The URL is always the host's, never one from the page.
  bridge.registerReceiver(
    "TELEMETRY_OPEN",
    guarded("TELEMETRY_OPEN", (payload: unknown) => {
      const link = (payload as { link?: unknown } | null)?.link;
      if (isTelemetryLink(link)) openExternal(LINK_URL[link]);
    }),
  );

  bridge.registerReceiver(
    "TELEMETRY_NOTICE_SEEN",
    guarded("TELEMETRY_NOTICE_SEEN", () => getUsage()?.dismissNotice()),
  );

  // Measurement only. The release build compiles these receivers out. They must
  // never read or write the store: a probe would be persisted or replace the console's state.
  if (__CC3_PROBE__) {
    bridge.registerReceiver(
      "PROBE_REQUEST",
      guarded("PROBE_REQUEST", (payload: unknown) => {
        const answer = answerProbeRequest(payload);
        if (answer === null) {
          console.warn("[cc3] Ignored a PROBE_REQUEST with no probeId");
          return;
        }
        if (!answer.ok) console.warn(`[cc3] Refused PROBE_REQUEST: ${answer.problem}`);
        answer.sentAt = Date.now();
        bridge.sendToClient("PROBE_PAYLOAD", answer);
      }),
    );

    bridge.registerReceiver(
      "PROBE_UPLOAD",
      guarded("PROBE_UPLOAD", (payload: unknown) => {
        const answer = answerProbeUpload(payload, Date.now());
        if (answer === null) {
          console.warn("[cc3] Ignored a PROBE_UPLOAD with no probeId");
          return;
        }
        if (!answer.ok) console.warn(`[cc3] PROBE_UPLOAD failed: ${answer.problem}`);
        bridge.sendToClient("PROBE_RECEIVED", answer);
      }),
    );

    // The panel tests keep their init files in a scratch folder, never in the user's data folder
    // (CC3-T190).
    bridge.registerReceiver(
      "PROBE_INIT_FOLDER",
      guarded("PROBE_INIT_FOLDER", (payload: unknown) => {
        const folder = (payload as { folder?: unknown } | null)?.folder;
        if (folder !== null && (typeof folder !== "string" || folder.trim() === "")) {
          console.warn("[cc3] Ignored malformed PROBE_INIT_FOLDER:", payload);
          return;
        }
        useInitFolder(folder);
        bridge.sendToClient("PROBE_INIT_FOLDER_SET", { folder });
      }),
    );
  }
}

/**
 * document.theme.onUpdated does not fire for very light → light. The brightness is set in
 * the Preferences dialog, so the theme is also checked when that dialog closes: afterInvoke fires
 * after OK and Cancel alike.
 */
function listenToThemeActions() {
  const actions = app.menuActions;
  if (!actions || typeof actions.everyItem !== "function") return;
  const ids = new Set<number>(THEME_ACTION_IDS);
  // Plural reads: one call for all the actions, not one per action.
  const all = actions.everyItem();
  const areas: unknown = all.area;
  const allIds: unknown = all.id;
  if (Array.isArray(areas) && Array.isArray(allIds) && areas.length === allIds.length) {
    areas.forEach((area, i) => {
      if (area === PREFERENCES_AREA && typeof allIds[i] === "number") ids.add(allIds[i]);
    });
  }
  for (const id of ids) {
    const action = actions.itemByID(id);
    if (action && action.isValid) action.addEventListener("afterInvoke", checkTheme);
  }
}

function addHostListeners() {
  // Set first: if a step below fails, the next load must not add the listeners twice.
  hostListenersAdded = true;
  const theme = (document as any).theme;
  if (theme && theme.onUpdated && typeof theme.onUpdated.addListener === "function") {
    theme.onUpdated.addListener(sendTheme);
  } else {
    console.warn("[cc3] document.theme.onUpdated is unavailable: theme changes will not sync");
  }
  guarded("theme actions", listenToThemeActions)();
  app.addEventListener(Application.AFTER_SELECTION_CHANGED, onSelectionChanged);
  // Without consent start() writes and sends nothing.
  const usage = getUsage();
  if (usage) {
    usage.onChange(sendUsage);
    guarded("usage start", () => usage.start())();
    setInterval(
      guarded("usage tick", () => usage.tick()),
      USAGE_TICK_MS,
    );
  }
}

export function loadComm(id: string) {
  const webview = document.getElementById(id);
  if (!webview) {
    console.warn(`[cc3] loadComm: no element #${id}`);
    return;
  }
  if (current?.webview !== webview) {
    const bridge: HostBridge = new CommHostBridge<UI_to_ID, ID_to_UI>(id);
    registerReceivers(bridge);
    current = { webview, bridge };
  }
  if (!hostListenersAdded) addHostListeners();

  // A page that is still loading misses these and asks with PANEL_READY. A page that is
  // already listening gets them here.
  sendTheme();
  sendSelection();
}
