import { useCallback, useMemo, useState } from "react";
import type { DictClass, Dictionary, HelpText, Member } from "../../../../types/dictionary";
import type { InspectorSettings } from "../../../../types/messages";

export type SectionId = "properties" | "methods" | "values" | "statics";

export interface Location {
  cls: string;
  member?: string;
}

export interface Model {
  dict: Dictionary;
  byName: Map<string, DictClass>;
  sorted: DictClass[];
  members: { cls: DictClass; member: Member; section: SectionId }[];
}

export function buildModel(dict: Dictionary): Model {
  const classes = dict.classes;
  const byName = new Map(classes.map((c) => [c.name, c]));
  const sorted = [...classes].sort((a, b) =>
    a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
  );
  const members: Model["members"] = [];
  for (const cls of sorted)
    for (const s of sectionsOf(cls))
      for (const member of s.members) members.push({ cls, member, section: s.id });
  return { dict, byName, sorted, members };
}

export function helpTexts({ help, supplements = [] }: HelpText): string[] {
  return [help, ...supplements.map((s) => (s.label ? `${s.label}: ${s.text}` : s.text))];
}

const models = new WeakMap<Dictionary, Model>();

/** Built once per dictionary. The Inspector and the agents' lookup_api share it. */
export function modelOf(dict: Dictionary): Model {
  let m = models.get(dict);
  if (!m) {
    m = buildModel(dict);
    models.set(dict, m);
  }
  return m;
}

export interface Section {
  id: SectionId;
  label: string;
  members: Member[];
}

export function sectionsOf(cls: DictClass): Section[] {
  if (cls.kind === "enum")
    return [{ id: "values", label: "Values", members: cls.staticProperties }];
  const out: Section[] = [
    { id: "properties", label: "Properties", members: cls.properties },
    { id: "methods", label: "Methods", members: cls.methods },
  ];
  const statics = [...cls.staticProperties, ...cls.staticMethods];
  if (statics.length) out.push({ id: "statics", label: "Constants", members: statics });
  return out;
}

/** An enum's values always stay in the declared order. */
export function ordered(
  members: Member[],
  sort: InspectorSettings["memberOrder"],
  section: SectionId,
): Member[] {
  if (sort === "declared" || section === "values") return members;
  return [...members].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

/** The four-character code of an enum value, if its four bytes are all printable ASCII. */
export function fourCharCode(value: string | undefined): string | null {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0x20202020 || n > 0x7e7e7e7e) return null;
  const bytes = [24, 16, 8, 0].map((s) => (n >>> s) & 0xff);
  if (!bytes.every((b) => b >= 0x20 && b <= 0x7e)) return null;
  return String.fromCharCode(...bytes);
}

/** The initials of a camel-case name: TextFrame → tf, PDFExportPreset → pep. */
function humps(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_]+/)
    .map((w) => w[0] ?? "")
    .join("")
    .toLowerCase();
}

/** How well `q`, in lower case, matches `name`. 0 is no match. */
export function score(name: string, q: string): number {
  if (!q) return 1;
  const n = name.toLowerCase();
  if (n === q) return 1000;
  if (n.startsWith(q)) return 800 - n.length;
  if (humps(name).startsWith(q)) return 700 - n.length;
  const at = n.indexOf(q);
  if (at > 0) return (/[A-Z_]/.test(name[at]) ? 500 : 300) - n.length;
  let i = 0;
  for (const ch of n) if (ch === q[i]) i++;
  return i === q.length ? 100 - n.length : 0;
}

export interface Hit {
  loc: Location;
  cls: DictClass;
  member?: Member;
  excerpt?: string;
}

const LIMIT = 60;

/** Best hits first. An agent's lookup passes a higher `limit` than the jump field. */
export function search(model: Model, raw: string, advanced: boolean, limit = LIMIT): Hit[] {
  const query = raw.trim();
  if (!query) return [];
  if (advanced) {
    const typed = /^type:\s*(\S+)$/i.exec(query);
    if (typed) {
      const t = typed[1].toLowerCase();
      return (
        model.members
          // Both sides count, so `type:String` also finds what only accepts a String.
          .filter(({ member }) =>
            [...member.type.union, ...(member.type.accepts ?? [])].some(
              (r) => r.name.toLowerCase() === t,
            ),
          )
          .slice(0, limit)
          .map(({ cls, member }) => ({ loc: { cls: cls.name, member: member.name }, cls, member }))
      );
    }
    const help = /^help:\s*(.+)$/i.exec(query);
    if (help) {
      const words = help[1].toLowerCase();
      const out: Hit[] = [];
      for (const { cls, member } of model.members) {
        const text = helpTexts(member).join(" ");
        const at = text.toLowerCase().indexOf(words);
        if (at < 0) continue;
        const excerpt = text.slice(Math.max(0, at - 24), at + words.length + 32);
        out.push({ loc: { cls: cls.name, member: member.name }, cls, member, excerpt });
        if (out.length >= limit) break;
      }
      return out;
    }
  }
  const dot = query.indexOf(".");
  const q = (dot < 0 ? query : query.slice(0, dot)).toLowerCase();
  const scoredClasses = model.sorted
    .map((cls) => ({ cls, s: score(cls.name, q) }))
    .filter((x) => x.s > 0);
  if (dot >= 0) {
    const m = query.slice(dot + 1).toLowerCase();
    const out: (Hit & { s: number })[] = [];
    for (const { cls, s } of scoredClasses.sort((a, b) => b.s - a.s).slice(0, 8))
      for (const sec of sectionsOf(cls))
        for (const member of sec.members) {
          const ms = score(member.name, m);
          if (ms > 0)
            out.push({ loc: { cls: cls.name, member: member.name }, cls, member, s: s + ms });
        }
    return out.sort((a, b) => b.s - a.s).slice(0, limit);
  }
  const classHits: (Hit & { s: number })[] = scoredClasses.map(({ cls, s }) => ({
    loc: { cls: cls.name },
    cls,
    s: s + 50,
  }));
  // Only good member matches are added, and they rank below a class with the same score.
  const memberHits: (Hit & { s: number })[] = [];
  if (q.length >= 2)
    for (const { cls, member } of model.members) {
      const s = score(member.name, q);
      if (s >= 300)
        memberHits.push({ loc: { cls: cls.name, member: member.name }, cls, member, s });
    }
  return [...classHits, ...memberHits].sort((a, b) => b.s - a.s).slice(0, limit);
}

/** The classes that have a member with this name. */
export function namesakes(model: Model, name: string): DictClass[] {
  return model.members.filter((m) => m.member.name === name).map((m) => m.cls);
}

export const HISTORY_MAX = 200;

export function useHistory(start: Location) {
  const [state, setState] = useState({ stack: [start], at: 0 });
  const go = useCallback((loc: Location) => {
    setState(({ stack, at }) => {
      const here = stack[at];
      if (here.cls === loc.cls && here.member === loc.member) return { stack, at };
      const next = [...stack.slice(0, at + 1), loc].slice(-HISTORY_MAX);
      return { stack: next, at: next.length - 1 };
    });
  }, []);
  const back = useCallback(() => setState((s) => ({ ...s, at: Math.max(0, s.at - 1) })), []);
  const forward = useCallback(
    () => setState((s) => ({ ...s, at: Math.min(s.stack.length - 1, s.at + 1) })),
    [],
  );
  // Memoised, so the panel's other renders do not render the Inspector or run its effects
  // (CC3-T173).
  return useMemo(
    () => ({
      loc: state.stack[state.at],
      go,
      back,
      forward,
      canBack: state.at > 0,
      canForward: state.at < state.stack.length - 1,
      recent: recentClasses(state.stack, state.at),
    }),
    [state, go, back, forward],
  );
}

export type Nav = ReturnType<typeof useHistory>;

export function recentClasses(stack: Location[], at: number): string[] {
  const out = [stack[at].cls];
  const seen = new Set(out);
  for (let i = stack.length - 1; i >= 0; i--) {
    const c = stack[i].cls;
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(c);
  }
  return out;
}
