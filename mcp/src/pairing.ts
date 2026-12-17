import fs from "node:fs";
import path from "node:path";
import {
  AGENTS_FOLDER,
  cleanClient,
  isHelperAnnouncement,
  LINK_PROTOCOL,
  type HelperAnnouncement,
} from "../../types/agent-link";

/**
 * The pairing file, `<versionFolder>/agents/<helperId>.json`, tells the panel where to link
 * (CC3-T97). The host never deletes one. When a helper is killed, the panel ignores its
 * file once the heartbeat is stale, and the next helper's sweep removes it.
 */

/**
 * A rename fails with these on Windows while a reader has the target open. It is retried
 * soon, because until the next heartbeat the panel would show the old client name.
 */
const TRANSIENT = new Set(["EPERM", "EACCES", "EBUSY"]);
export const RETRY_MS = 100;
export const RETRY_LIMIT = 20;
/** A file this old is swept even if its pid is alive, because the pid must have been reused. */
export const SWEEP_AFTER_MS = 24 * 60 * 60 * 1000;
/** A `.tmp` lives for one write, so an older one was left by a helper that died while writing. */
export const TMP_SWEEP_AFTER_MS = 60 * 1000;

export interface HelperIdentity {
  helperId: string;
  port: number;
  token: string;
  pid: number;
}

const code = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;

export class Announcer {
  private client = "agent";
  private readonly started: number;
  private readonly dirs = new Set<string>();
  private readonly retries = new Map<string, ReturnType<typeof setTimeout>>();
  private closed = false;
  private live = true;

  constructor(
    private readonly id: HelperIdentity,
    private readonly now: () => number = Date.now,
  ) {
    this.started = now();
  }

  get folders(): string[] {
    return [...this.dirs];
  }

  get clientName(): string {
    return this.client;
  }

  announcement(): HelperAnnouncement {
    return {
      protocol: LINK_PROTOCOL,
      ...this.id,
      client: this.client,
      started: this.started,
      heartbeat: this.now(),
    };
  }

  get announcing(): boolean {
    return this.live && !this.closed;
  }

  /** While withdrawn it only remembers the folder, and `resume` writes the file. */
  announceInto(versionFolder: string): void {
    if (this.closed) return;
    const dir = path.join(versionFolder, AGENTS_FOLDER);
    if (this.dirs.has(dir)) return;
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    } catch (e) {
      console.error(`[cc3-mcp] cannot create ${dir}: ${String(e)}`);
      return;
    }
    this.dirs.add(dir);
    if (this.live) this.write(dir);
  }

  setClient(name: unknown): void {
    this.client = cleanClient(name);
    this.beat();
  }

  beat(): void {
    if (this.closed || !this.live) return;
    for (const dir of this.dirs) this.write(dir);
  }

  /** Removes the files until `resume` writes them again. */
  withdraw(): void {
    this.live = false;
    this.unlinkAll();
  }

  resume(): void {
    if (this.closed) return;
    this.live = true;
    this.beat();
  }

  close(): void {
    this.closed = true;
    this.unlinkAll();
  }

  private unlinkAll(): void {
    for (const t of this.retries.values()) clearTimeout(t);
    this.retries.clear();
    for (const dir of this.dirs)
      for (const ext of [".json", ".tmp"]) {
        try {
          fs.unlinkSync(path.join(dir, this.id.helperId + ext));
        } catch {
          // already gone, or the folder with it
        }
      }
  }

  private write(dir: string, attempt = 0): void {
    const pending = this.retries.get(dir);
    if (pending !== undefined) clearTimeout(pending);
    this.retries.delete(dir);
    // The host reads only `*.json`, so with a rename it never sees a half-written file.
    const tmp = path.join(dir, `${this.id.helperId}.tmp`);
    const file = path.join(dir, `${this.id.helperId}.json`);
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.announcement()), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (e) {
      if (!TRANSIENT.has(code(e) as string)) {
        console.error(`[cc3-mcp] cannot write ${file}: ${String(e)}`);
        return;
      }
      if (attempt + 1 >= RETRY_LIMIT) return;
      const t = setTimeout(() => {
        this.retries.delete(dir);
        if (!this.closed && this.live) this.write(dir, attempt + 1);
      }, RETRY_MS);
      t.unref?.();
      this.retries.set(dir, t);
    }
  }
}

/** Only ESRCH means that the process is gone. EPERM, for example, means that it is alive. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return code(e) !== "ESRCH";
  }
}

/**
 * Removes the files of helpers that are certainly dead, and returns their names. A live pid with a
 * stale heartbeat may only have stalled, so its file stays until SWEEP_AFTER_MS.
 */
export function sweep(
  agentsDir: string,
  selfId: string,
  now: number = Date.now(),
  alive: (pid: number) => boolean = pidAlive,
): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(agentsDir);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    if (name.endsWith(".tmp") && name !== `${selfId}.tmp`) {
      const file = path.join(agentsDir, name);
      try {
        if (now - fs.statSync(file).mtimeMs > TMP_SWEEP_AFTER_MS) {
          fs.unlinkSync(file);
          removed.push(name);
        }
      } catch {
        // already gone, or open: the next sweep tries again
      }
      continue;
    }
    if (!name.endsWith(".json") || name === `${selfId}.json`) continue;
    const file = path.join(agentsDir, name);
    let a: unknown;
    try {
      a = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (!isHelperAnnouncement(a)) continue;
    if (alive(a.pid) && now - a.heartbeat <= SWEEP_AFTER_MS) continue;
    try {
      fs.unlinkSync(file);
      removed.push(name);
    } catch {
      // already gone, or open: the next sweep tries again
    }
  }
  return removed;
}
