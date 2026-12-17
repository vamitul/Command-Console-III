import os from "os";
import { app } from "indesign";

/**
 * `<userData>/Command-Console-III/IDSN/Version <major>`, as CC II's. Not UXP's
 * plugin-data, which UXP owns and splits by install source, so data survives a reinstall
 * and a dev copy shares it. `<userData>` is CEP's and ExtendScript's `Folder.userData`; UXP has no
 * getter for it and no `process.env.APPDATA`, so it is derived from the home folder and
 * the platform.
 */

const APP_FOLDER = "Command-Console-III";
/** CC II's app id segment; CC3 runs only in InDesign. */
const HOST_FOLDER = "IDSN";

export interface FolderInputs {
  homedir: unknown;
  platform: unknown;
  version: unknown;
}

export function majorVersion(version: unknown): number | null {
  if (typeof version !== "string") return null;
  const match = /^(\d+)(\.|$)/.exec(version.trim());
  if (match === null) return null;
  const major = Number(match[1]);
  return major > 0 ? major : null;
}

export function dataFolderPath({ homedir, platform, version }: FolderInputs): string | null {
  const major = majorVersion(version);
  if (major === null || typeof homedir !== "string" || homedir.trim() === "") return null;
  const home = homedir.replace(/[\\/]+$/, "");
  const parts = [APP_FOLDER, HOST_FOLDER, `Version ${major}`];
  if (platform === "win32") return [home, "AppData", "Roaming", ...parts].join("\\");
  if (platform === "darwin") return [home, "Library", "Application Support", ...parts].join("/");
  return null;
}

/** Null when it cannot be worked out (the caller falls back). */
export function getDataFolder(): string | null {
  try {
    return dataFolderPath({ homedir: os.homedir(), platform: os.platform(), version: app.version });
  } catch (e) {
    console.warn("[cc3] Could not work out the data folder:", e);
    return null;
  }
}

export function inFolder(folder: string, name: string): string {
  return folder.includes("\\") ? `${folder}\\${name}` : `${folder}/${name}`;
}
