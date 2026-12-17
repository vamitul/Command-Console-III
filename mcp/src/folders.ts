import fs from "node:fs";
import path from "node:path";

/**
 * Must find the same folders as the host's `src/console/data-folder.ts`. The cases in
 * `test/support/data-folders.ts` pin both.
 */

const APP_FOLDER = "Command-Console-III";
const HOST_FOLDER = "IDSN";
const VERSION = /^Version (\d+)$/;

/** InDesign 2025 is major version 20. */
export const majorOfYear = (year: number): number => year - 2005;
export const yearOfMajor = (major: number): number => major + 2005;

export function dataRoot(homedir: string, platform: string): string | null {
  if (homedir.trim() === "") return null;
  const home = homedir.replace(/[\\/]+$/, "");
  if (platform === "win32")
    return path.win32.join(home, "AppData", "Roaming", APP_FOLDER, HOST_FOLDER);
  if (platform === "darwin")
    return path.posix.join(home, "Library", "Application Support", APP_FOLDER, HOST_FOLDER);
  return null;
}

export function versionFolder(root: string, major: number, platform: string): string {
  return (platform === "win32" ? path.win32 : path.posix).join(root, `Version ${major}`);
}

export interface Target {
  major: number;
  folder: string;
}

/**
 * Never throws. With `years` it returns only those, and creates a missing folder, because CC3
 * itself creates one only on its first run.
 */
export function listTargets(root: string, platform: string, years?: readonly number[]): Target[] {
  if (years !== undefined) {
    const out: Target[] = [];
    for (const year of years) {
      const major = majorOfYear(year);
      const folder = versionFolder(root, major, platform);
      try {
        fs.mkdirSync(folder, { recursive: true });
        out.push({ major, folder });
      } catch (e) {
        console.error(`[cc3-mcp] cannot create ${folder}: ${String(e)}`);
      }
    }
    return out;
  }
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const out: Target[] = [];
  for (const name of names) {
    const m = VERSION.exec(name);
    if (m === null) continue;
    const folder = versionFolder(root, Number(m[1]), platform);
    try {
      if (fs.statSync(folder).isDirectory()) out.push({ major: Number(m[1]), folder });
    } catch {
      // gone between the listing and the stat
    }
  }
  return out.sort((a, b) => a.major - b.major);
}

export function parseYears(v: string): number[] | null {
  const parts = v.split(",").map((s) => s.trim());
  if (parts.length === 0 || parts.some((p) => !/^20\d\d$/.test(p))) return null;
  const years = parts.map(Number).filter((y) => y >= 2020);
  return years.length === parts.length ? [...new Set(years)] : null;
}
