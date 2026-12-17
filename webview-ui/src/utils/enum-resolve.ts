import type { DictClass, Member } from "../../../types/dictionary";
import type { Envelope, ResultPath } from "../../../types/messages";

/**
 * The engines name every enum that has the value's name and number, as in `A.X| B.X`, because the
 * value carries nothing more. The dictionary narrows them from where the value was read.
 */

export type Classes = ReadonlyMap<string, DictClass>;

export interface EnumHint {
  owners?: readonly string[];
  prop?: string;
  enum?: string;
}

export interface EnumPick {
  pick: string;
  /** The other candidates, likeliest first. Empty unless `how` is `prior`. */
  rest: string[];
  /**
   * - only: there is one candidate.
   * - exact: from the owning class's property, or from the enum the source names
   *   (`Justification.LEFT_ALIGN`).
   * - named: from the property's name alone, across every class.
   * - prior: a guess. Ranked by how much of the enum's name the typed source echoes, then by how
   *   many properties use the enum.
   */
  how: "only" | "exact" | "named" | "prior";
}

export function candidatesOf(text: string): string[] {
  return text
    .split("|")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const enumOf = (candidate: string) => {
  const dot = candidate.indexOf(".");
  return dot > 0 ? candidate.slice(0, dot) : candidate;
};

const classTypes = (m: Member, classes: Classes) =>
  m.type.union.filter((t) => t.kind === "class" && classes.has(t.name)).map((t) => t.name);

const enumTypes = (m: Member, classes: Classes) =>
  classTypes(m, classes).filter((n) => classes.get(n)?.kind === "enum");

const byName = new WeakMap<Classes, Map<string, Set<string>>>();
function enumsNamed(prop: string, classes: Classes): Set<string> {
  let index = byName.get(classes);
  if (!index) {
    index = new Map();
    for (const cls of classes.values()) {
      if (cls.kind === "enum") continue;
      for (const m of cls.properties) {
        const enums = enumTypes(m, classes);
        if (enums.length === 0) continue;
        let set = index.get(m.name);
        if (!set) index.set(m.name, (set = new Set()));
        for (const e of enums) set.add(e);
      }
    }
    byName.set(classes, index);
  }
  return index.get(prop) ?? new Set();
}

function enumsOfOwners(owners: readonly string[], prop: string, classes: Classes): Set<string> {
  const out = new Set<string>();
  for (const owner of owners) {
    const m = classes.get(owner)?.properties.find((p) => p.name === prop);
    if (m) for (const e of enumTypes(m, classes)) out.add(e);
  }
  return out;
}

const uses = (candidate: string, classes: Classes) =>
  classes.get(enumOf(candidate))?.relations.memberOf.length ?? 0;

/** A shorter match is noise, such as `app` or `set`. */
export const MIN_ECHO = 4;

/** Cached for a few sources, because an entry's tree asks for the same pairs again. */
const echoes = new Map<string, Map<string, number>>();

/**
 * The length of the longest run of the enum name's letters found in the source, ignoring case: 12
 * for TextWrapModes in `textWrapMode`. 0 below MIN_ECHO.
 */
export function echoOf(enumName: string, source: string): number {
  let memo = echoes.get(source);
  if (!memo) {
    if (echoes.size >= 16) echoes.clear();
    echoes.set(source, (memo = new Map()));
  }
  const known = memo.get(enumName);
  if (known !== undefined) return known;
  const name = enumName.toLowerCase();
  const src = source.toLowerCase();
  let best = 0;
  // Longest first, so the first hit is the answer.
  for (let len = name.length; len >= MIN_ECHO && best === 0; len--)
    for (let i = 0; i + len <= name.length; i++)
      if (src.includes(name.slice(i, i + len))) {
        best = len;
        break;
      }
  memo.set(enumName, best);
  return best;
}

export function resolveEnum(text: string, hint: EnumHint, classes: Classes, source = ""): EnumPick {
  const all = candidatesOf(text);
  if (all.length <= 1) return { pick: all[0] ?? text, rest: [], how: "only" };
  let pool = all;
  const narrow = (enums: Set<string>) => all.filter((c) => enums.has(enumOf(c)));
  if (hint.enum !== undefined) {
    const hit = narrow(new Set([hint.enum]));
    if (hit.length === 1) return { pick: hit[0], rest: [], how: "exact" };
  }
  if (hint.prop !== undefined) {
    if (hint.owners && hint.owners.length > 0) {
      const hit = narrow(enumsOfOwners(hint.owners, hint.prop, classes));
      if (hit.length === 1) return { pick: hit[0], rest: [], how: "exact" };
      if (hit.length > 1) pool = hit;
    }
    if (pool === all) {
      const hit = narrow(enumsNamed(hint.prop, classes));
      if (hit.length === 1) return { pick: hit[0], rest: [], how: "named" };
      if (hit.length > 1) pool = hit;
    }
  }
  const echo = (c: string) => (source === "" ? 0 : echoOf(enumOf(c), source));
  const likelier = (a: string, b: string) =>
    echo(b) - echo(a) || uses(b, classes) - uses(a, classes) || a.localeCompare(b);
  const ranked = [...pool].sort(likelier);
  const rest = [...ranked.slice(1), ...all.filter((c) => !pool.includes(c)).sort(likelier)];
  return { pick: ranked[0], rest, how: "prior" };
}

/** After `[i]`, a collection stands for its elements. */
const elementsOf = (name: string, classes: Classes) => classes.get(name)?.baseClass ?? name;

/** The classes one step leads to from `owners`, or undefined when the dictionary cannot say. */
function step(
  owners: readonly string[],
  s: ResultPath["steps"][number],
  classes: Classes,
): string[] | undefined {
  const out = new Set<string>();
  for (const owner of owners) {
    if (s.kind === "index") {
      out.add(elementsOf(owner, classes));
      continue;
    }
    const cls = classes.get(owner);
    const list = s.kind === "prop" ? cls?.properties : cls?.methods;
    const m = list?.find((x) => x.name === s.name);
    if (m) for (const t of classTypes(m, classes)) if (classes.get(t)?.kind !== "enum") out.add(t);
  }
  return out.size > 0 ? [...out] : undefined;
}

/**
 * `fields` is set when the path ends in `.properties`: the classes that own that object's keys.
 * `app` is the only root whose class is known.
 */
export function hintsOf(
  path: ResultPath | undefined,
  classes: Classes,
): { value: EnumHint; fields?: readonly string[] } {
  if (!path || path.steps.length === 0) return { value: {} };
  const last = path.steps[path.steps.length - 1];
  // `Enum.VALUE`, from the root or a step (`id.Justification.LEFT_ALIGN` in UXP).
  const prev = path.steps[path.steps.length - 2];
  const before = prev === undefined ? path.root : prev.kind === "prop" ? prev.name : undefined;
  if (last.kind === "prop" && before !== undefined && classes.get(before)?.kind === "enum")
    return { value: { enum: before } };
  let owners: string[] | undefined = path.root === "app" ? ["Application"] : undefined;
  for (const s of path.steps.slice(0, -1)) {
    if (!owners) break;
    owners = step(owners, s, classes);
  }
  if (last.kind !== "prop") return { value: {} };
  if (last.name === "properties") return { value: {}, fields: owners ?? [] };
  return { value: owners ? { owners, prop: last.name } : { prop: last.name } };
}

/**
 * Where a value sits, to resolve its enum values. A Map's entries and a reflection's members have
 * no known place, so they get NO_HINT.
 */
export interface EnumScope {
  hint: EnumHint;
  /** For the object at `X.properties`: the classes that own its keys. */
  fields?: readonly string[];
}
export const NO_HINT: EnumScope = { hint: {} };
// The same object per parent scope and key, so the value tree's memoised rows hold.
const keyScopes = new WeakMap<EnumScope, Map<string, EnumScope>>();
export function keyScope(scope: EnumScope, key: string): EnumScope {
  let byKey = keyScopes.get(scope);
  if (!byKey) keyScopes.set(scope, (byKey = new Map()));
  let out = byKey.get(key);
  if (!out) {
    out = { hint: scope.fields ? { owners: scope.fields, prop: key } : { prop: key } };
    byKey.set(key, out);
  }
  return out;
}
const itemScopes = new WeakMap<EnumScope, EnumScope>();
export function itemScope(scope: EnumScope): EnumScope {
  let out = itemScopes.get(scope);
  if (!out) itemScopes.set(scope, (out = { hint: scope.hint }));
  return out;
}
export function rootScope(path: ResultPath | undefined, classes: Classes): EnumScope {
  const hints = hintsOf(path, classes);
  return { hint: hints.value, fields: hints.fields };
}

/**
 * Whether the value shows a guessed enum anywhere, for the toast that explains a guess. It must
 * follow the rules of the console's value tree.
 */
export function hasGuess(env: unknown, scope: EnumScope, classes: Classes, source = ""): boolean {
  if (env === null || typeof env !== "object") return false;
  const e = env as Envelope;
  switch (e.dataType) {
    case "ENUM":
      return (
        typeof e.response === "string" &&
        resolveEnum(e.response, scope.hint, classes, source).how === "prior"
      );
    case "ARRAY":
    case "SET":
      return (
        Array.isArray(e.response) &&
        e.response.some((item) => hasGuess(item, itemScope(scope), classes, source))
      );
    case "OBJECT":
      return (
        e.response !== null &&
        typeof e.response === "object" &&
        Object.entries(e.response).some(([key, child]) =>
          hasGuess(child, keyScope(scope, key), classes, source),
        )
      );
    case "MAP":
      return (
        Array.isArray(e.response) &&
        e.response.some((pair) =>
          (Array.isArray(pair) ? pair : [pair]).some((v) => hasGuess(v, NO_HINT, classes, source)),
        )
      );
    case "REFLECTION":
    case "REFLINFO":
      return Object.values(e.response?.members ?? {}).some((v) =>
        hasGuess(v, NO_HINT, classes, source),
      );
    default:
      return false;
  }
}
