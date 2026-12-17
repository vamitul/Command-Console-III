/**
 * A failed run's engine catches the error to write its done line, so its undo step and its changes
 * stay. Ids, undo-history lengths, newest steps and modified flags of the open
 * documents are read before and after; any difference is a change. A step that changes nothing adds
 * no undo step. Every read is guarded: an unreadable state is null, which
 * compares as unknown.
 */

interface Dom {
  documents: { length: number; item(i: number): unknown };
}

type Obj = Record<string, unknown>;

function docState(doc: unknown): string | null {
  if (typeof doc !== "object" || doc === null) return null;
  const d = doc as Obj;
  if (d.isValid === false) return null;
  const h = d.undoHistory as unknown;
  if (!Array.isArray(h)) return null;
  const top = h.length > 0 ? String(h[0]) : "";
  return JSON.stringify([d.id, h.length, top, d.modified === true]);
}

export function documentsState(app: Dom): string | null {
  try {
    const n = app.documents.length;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) return null;
    const parts: string[] = [];
    for (let i = 0; i < n; i++) {
      const s = docState(app.documents.item(i));
      if (s === null) return null;
      parts.push(s);
    }
    return parts.sort().join("\n");
  } catch {
    return null;
  }
}

export function changedBetween(before: string | null, after: string | null): boolean | undefined {
  return before === null || after === null ? undefined : before !== after;
}
