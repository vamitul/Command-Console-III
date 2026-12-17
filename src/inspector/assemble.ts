import {
  DICTIONARY_FORMAT,
  type Argument,
  type ClassKind,
  type DictClass,
  type Dictionary,
  type Member,
  type RawArg,
  type RawClass,
  type RawClassError,
  type RawList,
  type RawMember,
  type Relations,
} from "../../types/dictionary";
import { helpFields } from "./help";
import { inferType } from "./infer-type";

/** Part of the cache key: installing or removing a plugin changes the class list. */
export function classListHash(classes: readonly string[]): string {
  const s = classes.join("\n");
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

const isRawError = (r: RawClass | RawClassError): r is RawClassError => "err" in r;

interface Names {
  classes: ReadonlySet<string>;
  enums: ReadonlySet<string>;
}

function argument(raw: RawArg, { classes }: Names): Argument {
  const arg: Argument = {
    name: raw.n,
    ...helpFields(raw.h),
    type: inferType({ name: raw.n, help: raw.h, raw, classes }),
    // @optional marks only arguments with a default value. The others say so in their help.
    optional: raw.o === 1 || /\(Optional\)/i.test(raw.h),
  };
  if (raw.v !== undefined) arg.defaultValue = raw.v;
  return arg;
}

function member(raw: RawMember, names: Names): Member {
  const { classes, enums } = names;
  const access = raw.k === "method" ? undefined : raw.k;
  const m: Member = {
    name: raw.n,
    access: raw.k,
    ...helpFields(raw.h),
    type: inferType({ name: raw.n, help: raw.h, raw, classes, access, enums }),
  };
  if (raw.v !== undefined) m.value = raw.v;
  if (raw.k === "method") m.arguments = (raw.args ?? []).map((a) => argument(a, names));
  return m;
}

const emptyRelations = (): Relations => ({ subclasses: [], returnedBy: [], memberOf: [] });

function buildRelations(classes: DictClass[]): void {
  const byName = new Map(classes.map((c) => [c.name, c]));
  for (const c of classes) {
    c.relations = emptyRelations();
  }
  const note = (
    target: string,
    list: "returnedBy" | "memberOf",
    className: string,
    name: string,
  ) => {
    const t = byName.get(target);
    if (!t) return;
    const refs = t.relations[list];
    if (!refs.some((r) => r.className === className && r.member === name)) {
      refs.push({ className, member: name });
    }
  };
  for (const c of classes) {
    if (c.superClass) byName.get(c.superClass)?.relations.subclasses.push(c.name);
    for (const m of [...c.properties, ...c.staticProperties]) {
      // Its union is often hundreds of classes long, and it says where an object lives, not what it is.
      if (m.name === "parent") continue;
      for (const ref of m.type.union)
        if (ref.kind === "class") note(ref.name, "memberOf", c.name, m.name);
    }
    for (const m of [...c.methods, ...c.staticMethods]) {
      for (const ref of m.type.union)
        if (ref.kind === "class") note(ref.name, "returnedBy", c.name, m.name);
    }
  }
}

function kindOf(
  raw: RawClass,
  names: ReadonlySet<string>,
): { kind: ClassKind; baseClass?: string } {
  if (raw.en === 1) return { kind: "enum" };
  const every = raw.m.find((m) => m.n === "everyItem");
  // A collection has an `everyItem` method, whose type is the element class.
  if (!every) return { kind: "class" };
  return names.has(every.t) ? { kind: "collection", baseClass: every.t } : { kind: "collection" };
}

/** Classes and members keep the order the engine gave them. */
export function assembleDictionary(
  list: RawList,
  records: (RawClass | RawClassError)[],
): Dictionary {
  const names = new Set(list.classes);
  const known: Names = {
    classes: names,
    enums: new Set(records.flatMap((r) => (!isRawError(r) && r.en === 1 ? [r.n] : []))),
  };
  const failed: RawClassError[] = [];
  const classes: DictClass[] = [];
  for (const raw of records) {
    if (isRawError(raw)) {
      failed.push({ n: raw.n, err: raw.err });
      continue;
    }
    const { kind, baseClass } = kindOf(raw, names);
    const c: DictClass = {
      name: raw.n,
      kind,
      ...helpFields(raw.h),
      properties: raw.p.map((m) => member(m, known)),
      methods: raw.m.map((m) => member(m, known)),
      staticProperties: raw.sp.map((m) => member(m, known)),
      staticMethods: raw.sm.map((m) => member(m, known)),
      relations: emptyRelations(),
    };
    if (raw.dy === 1) c.dynamic = true;
    if (raw.sc) c.superClass = raw.sc;
    if (baseClass) c.baseClass = baseClass;
    classes.push(c);
  }
  buildRelations(classes);
  return {
    format: DICTIONARY_FORMAT,
    app: { name: list.appName, version: list.appVersion },
    classListHash: classListHash(list.classes),
    toc: list.toc,
    classes,
    failed,
  };
}
