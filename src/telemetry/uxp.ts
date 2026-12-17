import fs from "fs";
import os from "os";
import type { PostReply, TelemetryIO } from "./client";

export const POST_TIMEOUT_MS = 20_000;

/**
 * Shared by every InDesign version and every Krommatine plugin. It is derived
 * from the home folder because UXP has no `%APPDATA%`. On any other platform it is null and
 * the client is off.
 */
export function telemetryFolder(homedir: unknown, platform: unknown): string | null {
  if (typeof homedir !== "string" || homedir.trim() === "") return null;
  const home = homedir.replace(/[\\/]+$/, "");
  if (platform === "win32")
    return [home, "AppData", "Roaming", "Krommatine", "telemetry"].join("\\");
  if (platform === "darwin")
    return [home, "Library", "Application Support", "Krommatine", "telemetry"].join("/");
  return null;
}

export function uxpTelemetryFolder(): string | null {
  try {
    return telemetryFolder(os.homedir(), os.platform());
  } catch (e) {
    console.warn("[telemetry] no telemetry folder:", e);
    return null;
  }
}

/** Only what this file uses. UXP's `mkdir` is async only. */
export interface TelemetryFs {
  readFileSync(path: string, options: { encoding: string }): string | ArrayBuffer;
  writeFileSync(path: string, data: string, options: { encoding: string }): unknown;
  lstatSync(path: string): { isDirectory(): boolean };
  readdirSync(path: string): unknown;
  /** Async, because `unlinkSync` is listed but fails in a 2025 plugin. */
  unlink(path: string): Promise<unknown>;
  mkdir(path: string, options: { recursive: boolean }): Promise<unknown>;
}

/** A name may hold one `/`, for the subfolder. */
export function createTelemetryIO(folder: string, fsys: TelemetryFs = fs as never): TelemetryIO {
  const sep = folder.includes("\\") ? "\\" : "/";
  const pathOf = (name: string) => [folder, ...name.split("/")].join(sep);
  const isDir = (path: string) => {
    try {
      return fsys.lstatSync(path).isDirectory();
    } catch {
      return false; // missing: a bare number is thrown
    }
  };
  return {
    async ensureFolders() {
      const sub = pathOf("installed");
      if (isDir(sub)) return true;
      try {
        await fsys.mkdir(sub, { recursive: true });
      } catch {
        // Another plugin or InDesign may have made it first. The check below decides.
      }
      return isDir(sub);
    },
    read(name) {
      try {
        const text = fsys.readFileSync(pathOf(name), { encoding: "utf-8" });
        return typeof text === "string" ? text : null;
      } catch {
        return null;
      }
    },
    write(name, text) {
      try {
        fsys.writeFileSync(pathOf(name), text, { encoding: "utf-8" });
        return true;
      } catch (e) {
        console.warn(`[telemetry] could not write ${pathOf(name)}:`, e);
        return false;
      }
    },
    async remove(name) {
      try {
        await fsys.unlink(pathOf(name));
      } catch {}
    },
    list(dir) {
      try {
        const names = fsys.readdirSync(pathOf(dir));
        return Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [];
      } catch {
        return [];
      }
    },
  };
}

/** Rejects when there is no reply. */
export async function fetchPost(
  url: string,
  headers: Record<string, string>,
  body: string,
): Promise<PostReply> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), POST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: "POST", headers, body, signal: abort.signal });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

/** A report is the user's day, never finer. */
export function localDate(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** From the platform's CSPRNG. */
export function randomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
