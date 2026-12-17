import type { AgentContext } from "../../types/messages";
import { majorVersion } from "../console/data-folder";

export const AGENT_SELECTION_MAX = 50;

type Dom = Record<string, any>;

const read = <T>(f: () => T): T | undefined => {
  try {
    return f();
  } catch {
    return undefined;
  }
};
const str = (v: unknown): string | null =>
  // An Enumerator's String() is its name.
  // oxlint-disable-next-line typescript/no-base-to-string
  v === undefined || v === null ? null : (read(() => String(v)) ?? null);
const bool = (v: unknown): boolean => v === true;
const count = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;

export interface ContextSettings {
  undoPerCommand: boolean;
  transpileBypass: boolean;
}

async function documentPath(doc: Dom): Promise<string | null> {
  // `fullName` throws for an unsaved document.
  if (read(() => doc.saved) !== true) return null;
  try {
    const entry: unknown = await doc.fullName;
    // Not the entry's `name`, which is the whole path from 2026.
    const p = (entry as { nativePath?: unknown } | null)?.nativePath;
    return typeof p === "string" ? p : null;
  } catch {
    return null;
  }
}

/**
 * The `toSpecifier()` of `app.documents.item(i)` is positional and names another document once one
 * comes forward. Without a readable id the result is null, because a handle that silently
 * moves is worse than none.
 */
export function documentSpecifier(id: unknown): string | null {
  return Number.isSafeInteger(id) && (id as number) >= 1 ? `/document[@id=${String(id)}]` : null;
}

async function readDocuments(app: Dom, n: number): Promise<AgentContext["documents"]> {
  // Throws when every open document is without a window: none is then marked active.
  const active = read(() => app.activeDocument) as Dom | undefined;
  const out: AgentContext["documents"] = [];
  for (let i = 0; i < n; i++) {
    const doc = read(() => app.documents.item(i)) as Dom | undefined;
    if (!doc || read(() => doc.isValid) !== true) continue;
    out.push({
      specifier: documentSpecifier(read(() => doc.id)),
      name: str(read(() => doc.name)) ?? "",
      active:
        active !== undefined && typeof doc.equals === "function"
          ? read(() => doc.equals(active)) === true
          : false,
      saved: bool(read(() => doc.saved)),
      modified: bool(read(() => doc.modified)),
      path: await documentPath(doc),
      pages: count(read(() => doc.pages.length)),
      // A document open without a window, such as a copy that a failed sandbox run left. One
      // whose windows cannot be read is not marked.
      hidden: count(read(() => doc.layoutWindows.length)) === 0,
    });
  }
  return out;
}

function readSelection(app: Dom): AgentContext["selection"] {
  const sel = read(() => app.selection) as unknown;
  if (!Array.isArray(sel)) return { total: 0, items: [] };
  const items: AgentContext["selection"]["items"] = [];
  for (const item of sel) {
    if (items.length >= AGENT_SELECTION_MAX) break;
    if (item === null || typeof item !== "object") continue;
    const it = item as Dom;
    if (read(() => it.isValid) !== true) continue;
    // Not built from an id, as a document's is: text has none.
    const specifier = read(() => it.toSpecifier());
    if (typeof specifier !== "string" || specifier === "") continue;
    const name = read(() => it.constructorName);
    items.push({ constructorName: typeof name === "string" ? name : "Object", specifier });
  }
  // `total` also counts the items left out above.
  return { total: sel.length, items };
}

function readUnits(app: Dom): AgentContext["units"] {
  const prefs = read(() => app.activeDocument.viewPreferences) as Dom | undefined;
  if (!prefs) return null;
  const horizontal = str(read(() => prefs.horizontalMeasurementUnits));
  const vertical = str(read(() => prefs.verticalMeasurementUnits));
  return horizontal !== null && vertical !== null ? { horizontal, vertical } : null;
}

export async function getContext(
  app: Dom,
  settings: ContextSettings,
  cc3Version: string,
): Promise<AgentContext> {
  const version = read(() => app.version);
  const major = majorVersion(version);
  const context: AgentContext = {
    indesign: {
      year: major === null ? null : major + 2005,
      version: typeof version === "string" ? version : "",
      locale: str(read(() => app.locale)),
    },
    cc3: {
      version: cc3Version,
      undoPerCommand: settings.undoPerCommand,
      transpileBypass: settings.transpileBypass,
    },
    documents: [],
    selection: { total: 0, items: [] },
    units: null,
  };
  const n = count(read(() => app.documents.length)) ?? 0;
  // With no document open, `app.selection` and `app.activeDocument` throw.
  if (n === 0) return context;
  context.documents = await readDocuments(app, n);
  context.selection = readSelection(app);
  context.units = readUnits(app);
  return context;
}
