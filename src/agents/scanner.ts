import fs from "fs";
import {
  AGENTS_FOLDER,
  isHelperAnnouncement,
  LINK_PROTOCOL,
  STALE_AFTER_MS,
} from "../../types/agent-link";
import type { AgentHelper } from "../../types/messages";
import { inFolder } from "../console/data-folder";

/**
 * Finds the MCP helpers announced in `<dataFolder>/agents/*.json`. The host never deletes
 * these files and only ignores a stale one.
 */

export const SCAN_MS = 2000;

export interface ScannerFs {
  readdirSync(path: string): unknown;
  readFileSync(path: string, options: { encoding: string }): string | ArrayBuffer;
}

/** Sorted, so that refresh() sees a change only when the helpers differ. */
export function readHelpers(
  agentsFolder: string,
  now: number,
  fsys: ScannerFs = fs as never,
): AgentHelper[] {
  let names: unknown;
  try {
    names = fsys.readdirSync(agentsFolder);
  } catch {
    return []; // no folder yet: no helper has announced itself (a bare number is thrown)
  }
  if (!Array.isArray(names)) return [];
  const out: AgentHelper[] = [];
  for (const name of names) {
    if (typeof name !== "string" || !name.endsWith(".json")) continue;
    let a: unknown;
    try {
      const text = fsys.readFileSync(inFolder(agentsFolder, name), { encoding: "utf-8" });
      if (typeof text !== "string") continue;
      a = JSON.parse(text);
    } catch {
      continue; // being written, or not JSON
    }
    if (!isHelperAnnouncement(a) || a.protocol !== LINK_PROTOCOL) continue;
    if (now - a.heartbeat > STALE_AFTER_MS) continue;
    out.push({ helperId: a.helperId, port: a.port, token: a.token, client: a.client });
  }
  return out.sort((x, y) => (x.helperId < y.helperId ? -1 : x.helperId > y.helperId ? 1 : 0));
}

export interface ScannerDeps {
  folder: () => string | null;
  allowed: () => boolean;
  send: (helpers: AgentHelper[]) => void;
  fs?: ScannerFs;
  now?: () => number;
}

/** Scans while Allow agents is on. When it goes off, sends `[]` once and stops. */
export class AgentScanner {
  private timer: ReturnType<typeof setInterval> | null = null;
  private last: string | null = null;

  constructor(private readonly deps: ScannerDeps) {}

  /** `force` sends the list even when it has not changed. */
  refresh(force = false): void {
    const on = this.deps.allowed();
    if (on && this.timer === null) this.timer = setInterval(() => this.refresh(), SCAN_MS);
    if (!on && this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const folder = on ? this.deps.folder() : null;
    const helpers =
      folder === null
        ? []
        : readHelpers(
            inFolder(folder, AGENTS_FOLDER),
            (this.deps.now ?? Date.now)(),
            this.deps.fs ?? (fs as never),
          );
    const key = JSON.stringify(helpers);
    if (!force && key === this.last) return;
    this.last = key;
    this.deps.send(helpers);
  }

  get running(): boolean {
    return this.timer !== null;
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}
