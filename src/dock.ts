import fs from "fs";
import os from "os";
import { app } from "indesign";
import { host } from "uxp";
import { majorVersion } from "./console/data-folder";
import { readStoredSettings } from "./console/state-store";

/**
 * InDesign applies the workspace before UXP registers its panels, so a docked UXP panel is lost at
 * every launch. Applying the active workspace again, once the plugin has
 * loaded, reloads the layout written at the last quit and docks the panel. The call blocks for
 * seconds, so it is made only when that layout has this plugin's panel in a dock.
 */

/** The native menu action named `Reset <active workspace>`. */
export const RESET_WORKSPACE_ACTION = 91219;
const CURRENT_SUFFIX = "_CurrentWorkspace.xml";

export interface WorkspaceInputs {
  homedir: unknown;
  platform: unknown;
  version: unknown;
  /** UXP's `host.uiLocale`, `en-US`; the folder is `en_US`. */
  locale: unknown;
}

export function workspacesFolder({ homedir, platform, version, locale }: WorkspaceInputs) {
  const major = majorVersion(version);
  if (major === null || typeof homedir !== "string" || homedir.trim() === "") return null;
  if (typeof locale !== "string" || !/^[a-z]{2,3}[-_][A-Za-z]{2,4}$/.test(locale)) return null;
  const home = homedir.replace(/[\\/]+$/, "");
  const tail = [`Version ${major}.0`, locale.replace("-", "_"), "Workspaces"];
  if (platform === "win32")
    return [home, "AppData", "Roaming", "Adobe", "InDesign", ...tail].join("\\");
  // shortcut: the macOS folder is Adobe's documented one, not measured; measure on a Mac.
  if (platform === "darwin")
    return [home, "Library", "Preferences", "Adobe InDesign", ...tail].join("/");
  return null;
}

/**
 * The newest `*_CurrentWorkspace.xml` is the active workspace's: a quit writes only that one. The
 * `Reset <name>` action must name it too, or a wrong guess would switch the user to another
 * workspace.
 */
export function activeWorkspace(
  files: { name: string; mtime: number }[],
  resetName: unknown,
): string | null {
  const current = files.filter((f) => f.name.endsWith(CURRENT_SUFFIX) && f.name !== CURRENT_SUFFIX);
  if (current.length === 0 || typeof resetName !== "string") return null;
  const newest = current.reduce((a, b) => (b.mtime > a.mtime ? b : a));
  const name = newest.name.slice(0, -CURRENT_SUFFIX.length);
  return resetName.includes(name) ? name : null;
}

export function dockedIn(xml: string, pluginId: string): boolean {
  if (pluginId === "") return false;
  const id = `UXPExtensionID=#quot;${pluginId}#quot;`;
  for (const dock of xml.matchAll(/<dock\b([^>]*)>([\s\S]*?)<\/dock>/g)) {
    if (!/\banchor="(left|right|top|bottom)"/.test(dock[1]!)) continue;
    for (const leaf of dock[2]!.matchAll(/#lt;OWLPaletteLeaf\b([^>]*)>/g)) {
      if (leaf[1]!.includes(id) && !leaf[1]!.includes("closed=#quot;true#quot;")) return true;
    }
  }
  return false;
}

export type DockOutcome = "off" | "no folder" | "no workspace" | "not docked" | "applied";

export function restoreDock(): DockOutcome {
  if (readStoredSettings().restoreDock === false) return "off";
  const folder = workspacesFolder({
    homedir: os.homedir(),
    platform: os.platform(),
    version: app.version,
    locale: host.uiLocale,
  });
  if (folder === null) return "no folder";
  const sep = folder.includes("\\") ? "\\" : "/";
  let names: string[];
  try {
    names = fs.readdirSync(folder) as string[];
  } catch {
    return "no folder"; // a missing folder throws, as a bare number
  }
  const files = names
    .filter((name) => typeof name === "string" && name.endsWith(CURRENT_SUFFIX))
    .map((name) => ({ name, mtime: Number(fs.lstatSync(folder + sep + name).mtime) }));
  const action = app.menuActions.itemByID(RESET_WORKSPACE_ACTION);
  const name = activeWorkspace(files, action.isValid ? action.name : null);
  if (name === null) return "no workspace";
  const manifest: unknown = JSON.parse(
    String(fs.readFileSync("plugin:/manifest.json", { encoding: "utf-8" })),
  );
  const pluginId = (manifest as { id?: unknown } | null)?.id;
  const xml = fs.readFileSync(folder + sep + name + CURRENT_SUFFIX, { encoding: "utf-8" });
  if (typeof pluginId !== "string" || typeof xml !== "string" || !dockedIn(xml, pluginId)) {
    return "not docked";
  }
  app.applyWorkspace(name);
  return "applied";
}
