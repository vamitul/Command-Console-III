import fs from "node:fs";
import path from "node:path";

/**
 * Removes the helper's temp files. Shutdown takes the ones that still wait for their
 * late removal, and a sweep at start takes what a killed helper left.
 */

/** A run that outlives its call may still write its file, so that is removed this much later. */
export const LATE_CLEANUP_MS = 5 * 60_000;
export const STALE_TEMP_MS = 24 * 60 * 60_000;

/** Must match only the names that `tempPath` makes, because the sweep deletes what matches. */
export const TEMP_NAME =
  /^cc3-(render|sandbox|screenshot)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|indd)$/;

const pending = new Set<string>();

export function removeLater(file: string): void {
  pending.add(file);
  setTimeout(() => {
    // Shutdown may have removed it already.
    if (pending.delete(file)) fs.rm(file, { force: true }, () => undefined);
  }, LATE_CLEANUP_MS).unref();
}

export function removePending(): void {
  for (const file of [...pending]) {
    pending.delete(file);
    try {
      fs.rmSync(file, { force: true });
    } catch {}
  }
}

export const pendingCount = (): number => pending.size;

/** Never throws. */
export function sweepTemp(dir: string, now = Date.now(), maxAgeMs = STALE_TEMP_MS): string[] {
  const removed: string[] = [];
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return removed;
  }
  for (const name of names) {
    if (!TEMP_NAME.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || now - st.mtimeMs < maxAgeMs) continue;
      fs.rmSync(file, { force: true });
      removed.push(name);
    } catch {
      /* in use, or already gone: the next start tries again */
    }
  }
  return removed;
}
