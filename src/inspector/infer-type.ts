import type { RawType, TypeInfo, TypeRef } from "../../types/dictionary";

/**
 * A member's type, from its declared type and its help text.
 *
 * The declared types are clean. What `any` stands for, and what else a typed member
 * accepts, is only in the help: "Can return: …", "Can accept: …", "Can also accept: …", and for
 * `parent`, "The parent of the X (a A, B or C)". A token that is neither a class nor a primitive is
 * kept as text, never guessed.
 */

const PRIMITIVES = new Map<string, string>(
  [
    "String",
    "Boolean",
    "Number",
    "Real",
    "Long Integer",
    "Short Integer",
    "Integer",
    "Unit",
    "Measurement Unit",
    "Function",
    "File",
    "Folder",
    "Object",
    "Array",
    "Date",
    "RegExp",
    "Any Type",
  ].map((p) => [p.toLowerCase(), p]),
);
PRIMITIVES.set("javascript function", "Function");

const DECLARED: Record<string, string> = {
  number: "Number",
  string: "String",
  bool: "Boolean",
  boolean: "Boolean",
};
const ANY = new Set(["any", "varies=any"]);
/**
 * InDesign's internal base classes. `parent`'s help names them, but scripts have no such classes, so
 * they are dropped instead of reported as unresolved text.
 */
const INTERNAL = new Set(["UIDBasedObject", "IDBasedObject", "NonIDBasedObject", "RootObject"]);
const MEASUREMENT_UNIT = "Measurement Unit (Number or String)=any";

const CLAUSE = /Can ((?:also )?(?:return|accept)):\s*/;
const ORDERED = /^Ordered array containing\b/i;

function clauseText(segment: string): string {
  const s = segment.replace(/\(Optional\)/gi, " ");
  const end = s.search(/\.(\s|$)/);
  return (end >= 0 ? s.slice(0, end) : s).trim();
}

export type ClauseLabel = "return" | "accept" | "also accept";

export function labelledClauseTokens(
  help: string,
): { label: ClauseLabel; tokens: string[] }[] | null {
  const parts = help.split(CLAUSE);
  if (parts.length < 3) return null;
  const out: { label: ClauseLabel; tokens: string[] }[] = [];
  for (let c = 1; c + 1 < parts.length; c += 2) {
    const tokens: string[] = [];
    out.push({ label: parts[c] as ClauseLabel, tokens });
    const text = clauseText(parts[c + 1]);
    const pieces = splitTopLevel(text);
    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i].trim();
      if (!piece) continue;
      // A tuple described in words is kept whole.
      if (ORDERED.test(piece)) {
        tokens.push(text.slice(text.indexOf(piece)).trim());
        break;
      }
      tokens.push(piece);
    }
  }
  return out;
}

/**
 * Splits on ", " and " or ", but never inside parentheses: "Measurement Unit (Number or String)" is
 * one token.
 */
export function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      const sep = text.startsWith(", ", i) ? 2 : text.startsWith(" or ", i) ? 4 : 0;
      if (sep > 0) {
        out.push(text.slice(start, i));
        start = i + sep;
        i += sep - 1;
      }
    }
  }
  out.push(text.slice(start));
  return out;
}

export function parentTokens(help: string): string[] | null {
  const m = /^The parent of the .+? \(a ([^()]+)\)\.?\s*$/.exec(help.trim());
  if (!m) return null;
  return m[1]
    .split(/, | or /)
    .map((t) => t.trim())
    .filter(Boolean);
}

function singulars(word: string): string[] {
  const out = [word];
  if (word.endsWith("ies")) out.push(word.replace(/ies$/, "y"));
  if (/(ches|shes|sses|xes)$/.test(word)) out.push(word.replace(/es$/, ""));
  if (word.endsWith("s")) out.push(word.replace(/s$/, ""));
  return out;
}

export function resolveToken(token: string, classes: ReadonlySet<string>): TypeRef | null {
  let t = token.trim().replace(/\.$/, "");
  const ref: Partial<TypeRef> = { isArray: false };
  const range = /\s*\(([^()]*\d[^()]*)\)$/.exec(t);
  if (range) {
    ref.range = range[1].trim();
    t = t.slice(0, range.index).trim();
  } else {
    t = t.replace(/\s*\([^()\d]*\)$/, "").trim();
  }
  const arrays = /^Array of (?:Arrays? of )?/i.exec(t);
  if (arrays) {
    ref.isArray = true;
    if (arrays[0].length > "Array of ".length) ref.arrayOfArrays = true;
    t = t.slice(arrays[0].length);
  }
  const count = /^(\d+) /.exec(t);
  if (count) {
    ref.count = Number(count[1]);
    t = t.slice(count[0].length);
  }
  t = t.replace(/\s+enumerators?$/i, "").trim();
  if (!t) return null;
  for (const word of singulars(t)) {
    if (classes.has(word)) return { ...ref, name: word, kind: "class" } as TypeRef;
  }
  for (const word of singulars(t)) {
    const p = PRIMITIVES.get(word.toLowerCase());
    if (p) return { ...ref, name: p, kind: "primitive" } as TypeRef;
  }
  return null;
}

const sameRef = (a: TypeRef, b: TypeRef) =>
  a.name === b.name &&
  a.isArray === b.isArray &&
  a.arrayOfArrays === b.arrayOfArrays &&
  a.count === b.count &&
  a.range === b.range;

function addRef(union: TypeRef[], ref: TypeRef) {
  if (!union.some((r) => sameRef(r, ref))) union.push(ref);
}

function bound(v: string | undefined): number | undefined {
  if (v === undefined || v.trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function helpRange(help: string): { min: number; max: number } | null {
  const m = /\(Range: (-?\d+(?:\.\d+)?) to (-?\d+(?:\.\d+)?)\)/.exec(help);
  return m ? { min: Number(m[1]), max: Number(m[2]) } : null;
}

export interface InferInput {
  /** `parent` has its own help pattern. */
  name: string;
  help: string;
  raw: RawType;
  classes: ReadonlySet<string>;
  /**
   * Absent for an argument and for a method's return. Each has only one side, so all its clauses form
   * one union.
   */
  access?: "readonly" | "readwrite";
  /** The enumerations among `classes`: an empty property of an enumeration type never reads `null`. */
  enums?: ReadonlySet<string>;
}

/** What an empty object-valued property reads, whatever its help says. */
const NULL_REF: TypeRef = { name: "null", isArray: false, kind: "primitive" };
const NOTHING = "NothingEnum";

function applyBounds(info: TypeInfo, raw: RawType, help: string): void {
  const min = bound(raw.mn);
  const max = bound(raw.mx);
  if (min !== undefined) info.min = min;
  if (max !== undefined) info.max = max;
  if (min === undefined && max === undefined) {
    const r = helpRange(help);
    if (r) {
      info.min = r.min;
      info.max = r.max;
    }
  }
}

function addDeclaredRefs(info: TypeInfo, declared: string, classes: ReadonlySet<string>): void {
  const { isArray, union } = info;
  if (declared === MEASUREMENT_UNIT) {
    info.declared = "Measurement Unit";
    info.measurementUnit = true;
    union.push(
      { name: "Number", isArray, kind: "primitive" },
      { name: "String", isArray, kind: "primitive" },
    );
  } else if (!ANY.has(declared) && declared !== "undefined") {
    const p = DECLARED[declared] ?? PRIMITIVES.get(declared.toLowerCase());
    union.push(
      classes.has(declared)
        ? { name: declared, isArray, kind: "class" }
        : { name: p ?? declared, isArray, kind: "primitive" },
    );
  }
}

/** On a property, "Can also accept:" names types it takes but never reads. */
function splitClauseTokens(
  name: string,
  help: string,
  access: InferInput["access"],
): { readTokens: string[]; writeTokens: string[] } {
  const parent = name === "parent" ? parentTokens(help) : null;
  const clauses = parent
    ? [{ label: "return" as const, tokens: parent }]
    : (labelledClauseTokens(help) ?? []);
  const readTokens: string[] = [];
  const writeTokens: string[] = [];
  for (const c of clauses) {
    if (access && c.label === "also accept") {
      if (access === "readwrite") writeTokens.push(...c.tokens);
    } else readTokens.push(...c.tokens);
  }
  return { readTokens, writeTokens };
}

function readsNothingOfAClass(union: TypeRef[], enums: ReadonlySet<string> | undefined): boolean {
  return (
    union.some((r) => r.name === NOTHING) &&
    union.some((r) => r.kind === "class" && r.name !== NOTHING && !enums?.has(r.name))
  );
}

/**
 * A property's `union` is what it reads. Types it only takes go to `accepts`, and are ignored on a
 * read-only property. Where the help of an object-valued property names
 * NothingEnum, an empty one reads `null`, so its union shows both.
 */
export function inferType({ name, help, raw, classes, access, enums }: InferInput): TypeInfo {
  const declared = raw.t;
  const isArray = raw.ar === 1;
  const union: TypeRef[] = [];
  const info: TypeInfo = {
    declared: DECLARED[declared] ?? declared,
    isArray,
    union,
    inferred: "declared",
  };

  applyBounds(info, raw, help);

  const isAny = ANY.has(declared);
  addDeclaredRefs(info, declared, classes);

  const { readTokens, writeTokens } = splitClauseTokens(name, help, access);
  if (readTokens.length + writeTokens.length === 0) {
    if (isAny) info.inferred = "none";
    return info;
  }
  const unresolved: string[] = [];
  const internal = (token: string) => INTERNAL.has(token.trim()) && !classes.has(token.trim());
  for (const token of readTokens) {
    const ref = resolveToken(token, classes);
    if (ref) addRef(union, ref);
    else if (!internal(token)) unresolved.push(token);
  }
  const accepts: TypeRef[] = [];
  for (const token of writeTokens) {
    const ref = resolveToken(token, classes);
    if (!ref) {
      if (!internal(token)) unresolved.push(token);
    } else if (!union.some((r) => sameRef(r, ref))) addRef(accepts, ref);
  }
  if (accepts.length > 0) info.accepts = accepts;
  if (access && readsNothingOfAClass(union, enums))
    union.splice(union.findIndex((r) => r.name === NOTHING) + 1, 0, NULL_REF);
  if (unresolved.length > 0) {
    info.unresolved = unresolved;
    info.inferred = "partial";
  } else {
    info.inferred = "full";
  }
  return info;
}
