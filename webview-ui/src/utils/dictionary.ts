import { DICTIONARY_FORMAT, type Dictionary } from "../../../types/dictionary";

/**
 * Null when the text is not the dictionary the host announced: it does not parse (a truncated
 * file), is another format or class list, or has the wrong shape. Checked per class and per member
 * for what the Inspector and the enum guesses read, so a damaged cache is rebuilt instead of
 * blanking the panel. The host built it from checked records.
 */
export function parseDictionary(text: string, classListHash: string): Dictionary | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const d = v as Partial<Dictionary>;
  if (d.format !== DICTIONARY_FORMAT || d.classListHash !== classListHash) return null;
  if (typeof d.app !== "object" || d.app === null || typeof d.app.version !== "string") return null;
  if (!Array.isArray(d.toc) || !Array.isArray(d.failed) || !Array.isArray(d.classes)) return null;
  const lists = ["properties", "methods", "staticProperties", "staticMethods"] as const;
  for (const c of d.classes as unknown[]) {
    if (typeof c !== "object" || c === null) return null;
    const cls = c as Record<string, unknown>;
    if (typeof cls.name !== "string" || typeof cls.kind !== "string") return null;
    if (!lists.every((k) => Array.isArray(cls[k]) && (cls[k] as unknown[]).every(isMember)))
      return null;
    if (typeof cls.relations !== "object" || cls.relations === null) return null;
    const rel = cls.relations as Record<string, unknown>;
    if (!["subclasses", "returnedBy", "memberOf"].every((k) => Array.isArray(rel[k]))) return null;
  }
  return d as Dictionary;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** A type the renderers can read: its union a list, its accepts absent or a list. */
const isType = (v: unknown): boolean =>
  isObject(v) && Array.isArray(v.union) && (v.accepts === undefined || Array.isArray(v.accepts));

function isMember(v: unknown): boolean {
  if (!isObject(v) || !isType(v.type)) return false;
  if (v.corrected !== undefined && !(isObject(v.corrected) && isType(v.corrected.type)))
    return false;
  return v.arguments === undefined || (Array.isArray(v.arguments) && v.arguments.every(isMember));
}
