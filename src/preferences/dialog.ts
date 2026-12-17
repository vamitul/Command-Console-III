import { CommHostBridge } from "../comm-bridge";
import type {
  ConsoleEngine,
  ConsoleSettings,
  DictionaryStatusMessage,
  ID_to_UI,
  PrefsCategory,
  UI_to_ID,
  UiTheme,
} from "../../types/messages";
import {
  guarded,
  isPrefsCategory,
  prefsCommitProblem,
  prefsFileRequestProblem,
} from "../../types/guards";
import type { PrefsFiles } from "./files";
import {
  isTelemetryLink,
  toTelemetryChoice,
  type TelemetryChoice,
  type TelemetryLink,
  type TelemetryView,
} from "../../types/telemetry-protocol";

/**
 * The Preferences dialog: a host `<dialog>` with its own `<webview>` and its own bridge. A bridge listens to one webview element, so this one and the panel's never hear each
 * other.
 *
 * The page edits a draft, and only OK stores it. The dialog element must be removed on every path: a
 * modal left open blocks InDesign.
 */

type DialogBridge = CommHostBridge<UI_to_ID, ID_to_UI>;

export const PREFS_WEBVIEW_ID = "prefs-webview";

/** In CSS px. The dialog cannot be resized. */
export const PREFS_SIZE = { width: 720, height: 520 } as const;

/**
 * The page is its own file and not `index.html?view=prefs`, because UXP drops the query from a local
 * src. The dev server's URL names no file, so the page's name is added to it.
 */
export function prefsSrcFor(panelSrc: string | null | undefined): string {
  const src = typeof panelSrc === "string" && panelSrc !== "" ? panelSrc : "./webview/index.html";
  return src.endsWith("index.html")
    ? src.replace(/index\.html$/, "prefs.html")
    : `${src.replace(/\/+$/, "")}/prefs.html`;
}

export interface PrefsHost {
  getSettings(): ConsoleSettings;
  updateSettings(next: ConsoleSettings): void;
  readInitScripts(): ConsoleSettings["initScripts"];
  setInitScript(engine: ConsoleEngine, text: string): void;
  getTheme(): UiTheme;
  settingsChanged(next: ConsoleSettings): void;
  files: PrefsFiles;
  /** Null before the first check. */
  getDictionary(): DictionaryStatusMessage | null;
  regenerateDictionary(): Promise<void>;
  /** Null when this build reports no usage data. */
  getTelemetry(): TelemetryView | null;
  changeTelemetry(choice: TelemetryChoice): void;
  openTelemetryLink(link: TelemetryLink): void;
}

/** The draft the dialog reopens on after a regeneration, not stored until OK. */
export interface PrefsResume {
  settings: ConsoleSettings;
  category: PrefsCategory;
  telemetry?: TelemetryChoice;
  /** The init scripts the dialog first opened on, before the regeneration. */
  initOpened?: ConsoleSettings["initScripts"];
}

interface UxpDialog extends HTMLDialogElement {
  uxpShowModal(options: {
    title: string;
    resize?: "none" | "horizontal" | "vertical" | "both";
    size?: { width: number; height: number };
  }): Promise<unknown>;
}

interface Session {
  dialog: UxpDialog;
  bridge: DialogBridge;
  close(value: string): void;
}

let session: Session | null = null;
let lastCategory: PrefsCategory = "general";

export const preferencesOpen = (): boolean => session !== null;

export function sendThemeToPreferences(theme: UiTheme) {
  session?.bridge.sendToClient("THEME_CHANGED", theme);
}

function rememberCategory(category: unknown) {
  if (isPrefsCategory(category)) lastCategory = category;
}

/** Returns false when a dialog is already open or this one could not be shown. Never throws. */
export function openPreferences(host: PrefsHost, resume?: PrefsResume): boolean {
  if (session) return false;
  const dialog = document.createElement("dialog") as UxpDialog;
  const webview = document.createElement("webview");
  let opened = false;
  // Set by Regenerate: run once the dialog is gone.
  let after: (() => Promise<void>) | null = null;
  // The init scripts the page opened on. OK writes only those changed in the dialog, so an edit made
  // meanwhile in another editor is not overwritten.
  let initOpened = resume?.initOpened ?? null;

  const finish = () => {
    if (session?.dialog === dialog) session = null;
    try {
      dialog.remove();
    } catch (e) {
      console.warn("[cc3] preferences: could not remove the dialog:", e);
    }
  };

  try {
    // The page gets the window's size only with this padding and the webview's vw and vh.
    dialog.style.padding = "0";
    webview.id = PREFS_WEBVIEW_ID;
    webview.setAttribute("uxpAllowInspector", "true");
    webview.setAttribute(
      "src",
      prefsSrcFor(document.getElementById("webview")?.getAttribute("src")),
    );
    Object.assign(webview.style, { width: "100vw", height: "100vh", border: "none" });
    dialog.appendChild(webview);
    document.body.appendChild(dialog);

    const bridge: DialogBridge = new CommHostBridge<UI_to_ID, ID_to_UI>(PREFS_WEBVIEW_ID);
    const close = (value: string) => {
      try {
        dialog.close(value);
      } catch (e) {
        console.warn("[cc3] preferences: close failed:", e);
        finish();
      }
    };
    session = { dialog, bridge, close };

    // The page asks once its receivers exist: a message sent at loadstop could arrive before them.
    bridge.registerReceiver(
      "PREFS_READY",
      guarded("PREFS_READY", () => {
        bridge.sendToClient("THEME_CHANGED", host.getTheme());
        const settings = resume?.settings ?? {
          ...host.getSettings(),
          initScripts: host.readInitScripts(),
        };
        initOpened ??= settings.initScripts;
        bridge.sendToClient("PREFS_INIT", {
          settings,
          category: resume?.category ?? lastCategory,
          dictionary: host.getDictionary(),
          telemetry: host.getTelemetry(),
          ...(resume?.telemetry ? { telemetryDraft: resume.telemetry } : {}),
        });
      }),
    );

    bridge.registerReceiver(
      "PREFS_COMMIT",
      guarded("PREFS_COMMIT", (payload: unknown) => {
        const problem = prefsCommitProblem(payload);
        if (problem !== null) {
          // Nothing is stored and the dialog stays open, so the user can still Cancel.
          console.warn(`[cc3] Ignored malformed PREFS_COMMIT: ${problem}`);
          return;
        }
        const { settings, category } = payload as UI_to_ID["PREFS_COMMIT"];
        rememberCategory(category);
        // The page does not own the engine or the display filter: they stay as stored.
        const stored = host.getSettings();
        const next: ConsoleSettings = { ...settings, engine: stored.engine };
        if (stored.displayFilter === undefined) delete next.displayFilter;
        else next.displayFilter = stored.displayFilter;
        host.updateSettings(next);
        const opened = initOpened ?? host.readInitScripts();
        for (const engine of ["extendscript", "uxp"] as const)
          if (next.initScripts[engine] !== opened[engine])
            host.setInitScript(engine, next.initScripts[engine]);
        close("ok");
        host.settingsChanged(next);
        // Last, so the settings are stored whatever this does.
        const choice = toTelemetryChoice((payload as UI_to_ID["PREFS_COMMIT"]).telemetry);
        if (choice !== null) host.changeTelemetry(choice);
      }),
    );

    // The page names a link. The URL is always the host's, never one from the page.
    bridge.registerReceiver(
      "TELEMETRY_OPEN",
      guarded("TELEMETRY_OPEN", (payload: unknown) => {
        const link = (payload as { link?: unknown } | null)?.link;
        if (isTelemetryLink(link)) host.openTelemetryLink(link);
      }),
    );

    bridge.registerReceiver(
      "PREFS_CANCEL",
      guarded("PREFS_CANCEL", (payload: unknown) => {
        rememberCategory((payload as { category?: unknown } | null)?.category);
        close("cancel");
      }),
    );

    // The picker opens over the dialog, which stays usable, so the page locks itself until
    // PREFS_FILE_DONE. If the dialog is closed meanwhile, the answer is dropped.
    const fileStep = (kind: "load" | "save") =>
      guarded(`PREFS_${kind.toUpperCase()}_INIT`, (payload: unknown) => {
        const problem = prefsFileRequestProblem(payload, kind);
        if (problem !== null) {
          console.warn(`[cc3] Ignored malformed PREFS_${kind.toUpperCase()}_INIT: ${problem}`);
          return;
        }
        const req = payload as UI_to_ID["PREFS_SAVE_INIT"];
        void runFileStep(host, kind, req).then(
          guarded("PREFS_FILE_DONE", (done: ID_to_UI["PREFS_FILE_DONE"]) => {
            if (session?.bridge === bridge) bridge.sendToClient("PREFS_FILE_DONE", done);
          }),
        );
      });
    bridge.registerReceiver("PREFS_LOAD_INIT", fileStep("load"));
    bridge.registerReceiver("PREFS_SAVE_INIT", fileStep("save"));

    // The dialog closes so the panel can show the generation, then reopens on the same draft
    // (CC3-T76).
    bridge.registerReceiver(
      "PREFS_REGENERATE",
      guarded("PREFS_REGENERATE", (payload: unknown) => {
        const problem = prefsCommitProblem(payload);
        if (problem !== null) {
          console.warn(`[cc3] Ignored malformed PREFS_REGENERATE: ${problem}`);
          return;
        }
        const req = payload as UI_to_ID["PREFS_REGENERATE"];
        const { settings, category } = req;
        rememberCategory(category);
        const telemetry = toTelemetryChoice(req.telemetry ?? null);
        const resumeWith: PrefsResume = {
          settings,
          category,
          ...(telemetry ? { telemetry } : {}),
          ...(initOpened ? { initOpened } : {}),
        };
        after = () => regenerateRoundTrip(host, resumeWith);
        close("regenerate");
      }),
    );

    webview.addEventListener(
      "loaderror",
      guarded("prefs loaderror", () => {
        // An empty modal would block InDesign for nothing.
        console.warn("[cc3] preferences: the page failed to load");
        close("error");
      }),
    );

    const shown = dialog.uxpShowModal({
      title: "Command Console Preferences",
      resize: "none",
      size: { ...PREFS_SIZE },
    });
    opened = true;
    // OK, Cancel and the native close all resolve. Only a failure rejects.
    Promise.resolve(shown).then(
      () => {
        finish();
        if (after) guarded("preferences file step", after)();
      },
      (e: unknown) => {
        console.warn("[cc3] preferences: the dialog failed:", e);
        finish();
      },
    );
    return true;
  } catch (e) {
    console.warn("[cc3] preferences: could not open the dialog:", e);
    if (!opened) finish();
    return false;
  }
}

/** Reopens the dialog on the same draft even when the regeneration fails. */
export async function regenerateRoundTrip(host: PrefsHost, resume: PrefsResume) {
  try {
    await host.regenerateDictionary();
  } catch (e) {
    console.warn("[cc3] preferences: the regeneration failed:", e);
  } finally {
    openPreferences(host, resume);
  }
}

/** Runs with the dialog open. Never throws: a failure becomes a notice. */
export async function runFileStep(
  host: PrefsHost,
  kind: "load" | "save",
  req: { engine: UI_to_ID["PREFS_LOAD_INIT"]["engine"]; text?: string },
): Promise<ID_to_UI["PREFS_FILE_DONE"]> {
  const { engine } = req;
  try {
    if (kind === "load") {
      const got = await host.files.load(engine);
      if (got.kind === "text") return { engine, text: got.text };
      if (got.kind === "error") return { engine, notice: got.message };
    } else {
      const got = await host.files.save(engine, req.text ?? "");
      if (got.kind === "error") return { engine, notice: got.message };
    }
    return { engine };
  } catch (e) {
    console.warn("[cc3] preferences: the file step failed:", e);
    return { engine, notice: "The file step failed." };
  }
}
