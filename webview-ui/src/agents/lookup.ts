import type {
  Argument,
  DictClass,
  Dictionary,
  HelpText,
  Member,
  TypeInfo,
  TypeRef,
} from "../../../types/dictionary";
import type { DictionaryStatusMessage } from "../../../types/messages";
import { LOOKUP_PAGE_DEFAULT, type LookupArgs } from "../../../types/agent-link";
import {
  fourCharCode,
  helpTexts,
  modelOf,
  ordered,
  search,
  sectionsOf,
  type Hit,
  type Model,
  type SectionId,
} from "../components/inspector/model";
import { typeText, writeTypes } from "../components/inspector/types";

/**
 * Answers from the dictionary the Inspector shows, with CC3's corrections.
 *
 * - A class name: the class and its members, paged by `offset`/`limit`.
 * - `Class.member`: that member in full.
 * - Anything else: the Inspector's jump search (`type:X`, `help:words`), one line per hit.
 */

export type LookupAnswer = { ok: true; text: string } | { ok: false; message: string };

export interface LookupSource {
  dictionary: Dictionary | null;
  status: DictionaryStatusMessage | null;
  readError: string | null;
}

/**
 * The helper cuts a longer answer (MAX_TEXT, 200,000), which would lose members. A page ends before
 * that and says where the next one starts.
 */
export const PAGE_TEXT_MAX = 150_000;

function fitting(lines: string[]): string[] {
  let used = 0;
  let n = 0;
  for (const l of lines) {
    used += l.length + 1;
    // At least one line goes, or paging would never advance.
    if (n > 0 && used > PAGE_TEXT_MAX) break;
    n++;
  }
  return lines.slice(0, n);
}

/** Relations listed per kind in a class's answer. The rest are only counted. */
export const RELATIONS_SHOWN = 20;

function unavailable(src: LookupSource): string {
  const s = src.status;
  if (src.readError) return src.readError;
  if (!s) return "The panel has not loaded InDesign's scripting dictionary yet; try again shortly.";
  switch (s.state) {
    case "checking":
      return "The panel is checking InDesign's scripting dictionary; try again in a few seconds.";
    case "generating":
      return `The panel is generating InDesign's scripting dictionary (${s.done} of ${s.total} classes); try again when it is done.`;
    case "failed":
      return `InDesign's scripting dictionary could not be read: ${s.message}`;
    case "ready":
      return "The panel is loading InDesign's scripting dictionary; try again in a few seconds.";
  }
}

function header(dict: Dictionary, status: DictionaryStatusMessage | null): string {
  const line = `${dict.app.name} ${dict.app.version} scripting dictionary (Command Console III).`;
  return status?.state === "ready" && status.stale
    ? `${line} It was generated from another InDesign version or DOM than the running one: some members may differ. Preferences › Inspector › Regenerate updates it.`
    : line;
}

function helpLine(item: HelpText): string {
  return helpTexts(item)
    .filter((p) => p.trim() !== "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function refText(r: TypeRef): string {
  if (r.tuple) return `[${r.tuple.map(refText).join(", ")}]`;
  const suffix = r.arrayOfArrays ? `[${r.count ?? ""}][]` : r.isArray ? `[${r.count ?? ""}]` : "";
  return `${r.name}${suffix}${r.range ? ` (${r.range})` : ""}`;
}

function fullType(t: TypeInfo): string {
  const arr = t.isArray ? "[]" : "";
  if (t.declared === "undefined" && !t.union.length) return "undefined";
  if (t.inferred === "none" || !t.union.length) return `any${arr}`;
  const read = t.union.map(refText).join(" | ");
  const write = writeTypes(t);
  const both = write ? `returns ${read}; accepts ${write.map(refText).join(" | ")}` : read;
  const unit = t.measurementUnit
    ? " (a measurement: a Number when read; a Number, or a String with a unit, when set)"
    : "";
  const bounds =
    t.min !== undefined || t.max !== undefined ? ` (range ${t.min ?? ""} to ${t.max ?? ""})` : "";
  const unresolved = t.unresolved?.length ? ` (also, unresolved: ${t.unresolved.join("; ")})` : "";
  return `${both}${unit}${bounds}${unresolved}`;
}

function argText(a: Argument, typed: (t: TypeInfo) => string): string {
  const def =
    a.defaultValue === undefined ? "" : ` = ${a.defaultValue === "" ? '""' : a.defaultValue}`;
  return `${a.name}${a.optional ? "?" : ""}: ${typed(a.type)}${def}`;
}

function enumValue(m: Member): string {
  const code = fourCharCode(m.value);
  return m.value === undefined ? "" : ` = ${m.value}${code ? ` ('${code}')` : ""}`;
}

function memberLine(m: Member, isEnum: boolean): string {
  const help = m.help.trim() ? ` — ${m.help.trim()}` : "";
  if (isEnum) return `${m.name}${enumValue(m)}${help}`;
  if (m.access === "method") {
    const args = (m.arguments ?? []).map((a) => argText(a, typeText)).join(", ");
    return `${m.name}(${args}): ${typeText(m.type)}${help}`;
  }
  const value = m.value !== undefined ? enumValue(m) : "";
  return `${m.name}: ${typeText(m.type)}${value}${m.access === "readonly" ? " [readonly]" : ""}${help}`;
}

function kindLine(cls: DictClass): string {
  if (cls.kind === "enum") return `enum ${cls.name}`;
  if (cls.kind === "collection")
    return `collection ${cls.name}${cls.baseClass ? ` of ${cls.baseClass}` : ""}`;
  return `class ${cls.name}${cls.superClass ? ` extends ${cls.superClass}` : ""}${cls.dynamic ? " (dynamic: instances take properties of their own)" : ""}`;
}

function listed(label: string, items: string[]): string | null {
  if (!items.length) return null;
  const shown = items.slice(0, RELATIONS_SHOWN).join(", ");
  const more = items.length > RELATIONS_SHOWN ? `, +${items.length - RELATIONS_SHOWN} more` : "";
  return `${label}: ${shown}${more}`;
}

function classAnswer(cls: DictClass, offset: number, limit: number): string {
  const out = [kindLine(cls)];
  const help = helpLine(cls);
  if (help) out.push(help);
  const r = cls.relations;
  for (const line of [
    listed("Subclasses", r.subclasses),
    listed(
      "Properties of this type",
      r.memberOf.map((m) => `${m.className}.${m.member}`),
    ),
    listed(
      "Returned by",
      r.returnedBy.map((m) => `${m.className}.${m.member}()`),
    ),
  ])
    if (line) out.push(line);
  const isEnum = cls.kind === "enum";
  const rows: { section: string; line: string }[] = [];
  for (const s of sectionsOf(cls)) {
    // The Inspector's order: members alphabetical, an enum's values as declared.
    for (const m of ordered(s.members, "az", s.id))
      rows.push({ section: s.label, line: memberLine(m, isEnum) });
  }
  const asked = rows.slice(offset, offset + limit);
  const page = asked.slice(0, fitting(asked.map((r) => r.line)).length);
  if (!rows.length) {
    out.push("No members.");
    return out.join("\n");
  }
  if (!page.length) {
    out.push(`No members from offset ${offset}: the class has ${rows.length}.`);
    return out.join("\n");
  }
  let section = "";
  for (const row of page) {
    if (row.section !== section) {
      section = row.section;
      out.push("", `${section}:`);
    }
    out.push(`  ${row.line}`);
  }
  const end = offset + page.length;
  if (offset > 0 || end < rows.length)
    out.push(
      "",
      `Members ${offset + 1}–${end} of ${rows.length}.${end < rows.length ? ` For more, pass offset: ${end}.` : ""}`,
    );
  out.push("", `For a member's full detail, look up "${cls.name}.<member>".`);
  return out.join("\n");
}

function memberAnswer(cls: DictClass, m: Member, section: SectionId): string {
  const isEnum = cls.kind === "enum";
  const where = `${cls.name}.${m.name}`;
  const out: string[] = [];
  if (isEnum) out.push(`${where}${enumValue(m)} (an enum value of ${cls.name})`);
  else if (m.access === "method") {
    const args = (m.arguments ?? []).map((a) => argText(a, fullType)).join(", ");
    out.push(
      `${where}(${args}): ${fullType(m.type)}`,
      section === "statics" ? "A static method, called on the class." : "A method.",
    );
  } else {
    out.push(
      `${where}: ${fullType(m.type)}${m.value !== undefined ? enumValue(m) : ""}`,
      section === "statics"
        ? "A constant of the class."
        : `A ${m.access === "readonly" ? "read-only" : "read-write"} property.`,
    );
  }
  const help = helpLine(m);
  if (help) out.push(help);
  if (m.corrected)
    out.push(
      `Corrected by Command Console III: ${m.corrected.why} InDesign's own text: ${helpLine(m.corrected.help) || "(none)"}`,
    );
  const args = m.arguments ?? [];
  if (args.length) {
    out.push("", "Arguments:");
    for (const a of args) {
      const ah = helpLine(a);
      out.push(
        `  ${argText(a, fullType)}${a.corrected?.obsolete ? " [obsolete: InDesign ignores it]" : ""}${ah ? ` — ${ah}` : ""}`,
      );
      if (a.corrected && !a.corrected.obsolete)
        out.push(`    Corrected by Command Console III: ${a.corrected.why}`);
    }
  }
  return out.join("\n");
}

function hitLine(hit: Hit): string {
  const { cls, member } = hit;
  if (!member) {
    const help = cls.help.trim() ? ` — ${cls.help.trim()}` : "";
    return `${cls.name} (${cls.kind})${help}`;
  }
  const isEnum = cls.kind === "enum";
  const line = `${cls.name}.${memberLine(member, isEnum)}`;
  // Says where a help: search matched, when the description shown does not contain it.
  const excerpt = hit.excerpt?.trim();
  return excerpt && !member.help.includes(excerpt) ? `${line} [matched: …${excerpt}…]` : line;
}

/** An exact match, or the only class that matches when case is ignored. */
function findClass(model: Model, name: string): DictClass | null {
  const exact = model.byName.get(name);
  if (exact) return exact;
  const lower = name.toLowerCase();
  const found = model.sorted.filter((c) => c.name.toLowerCase() === lower);
  return found.length === 1 ? found[0]! : null;
}

export function lookupApi(src: LookupSource, args: LookupArgs): LookupAnswer {
  const dict = src.dictionary;
  if (!dict) return { ok: false, message: unavailable(src) };
  const model = modelOf(dict);
  const query = args.query.trim();
  const offset = args.offset ?? 0;
  const limit = args.limit ?? LOOKUP_PAGE_DEFAULT;
  const top = header(dict, src.status);
  const answer = (body: string) => ({ ok: true as const, text: `${top}\n\n${body}` });

  const exactClass = /^[A-Za-z_$][\w$]*$/.test(query) ? findClass(model, query) : null;
  if (exactClass) return answer(classAnswer(exactClass, offset, limit));

  const dotted = /^([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)$/.exec(query);
  const dottedClass = dotted ? findClass(model, dotted[1]!) : null;
  if (dotted) {
    const cls = dottedClass;
    if (cls) {
      const found = sectionsOf(cls).flatMap((s) =>
        s.members.filter((m) => m.name === dotted[2]).map((m) => memberAnswer(cls, m, s.id)),
      );
      if (found.length) return answer(found.join("\n\n"));
    }
  }

  const hits = search(model, query, true, offset + limit + 1);
  const page = hits.slice(offset, offset + limit);
  if (!page.length)
    return answer(
      offset > 0 && hits.length
        ? `No more matches for "${query}" from offset ${offset}.`
        : dotted && dottedClass
          ? `${dottedClass.name} has no member "${dotted[2]}". Look up "${dottedClass.name}" for its members.`
          : `Nothing matches "${query}". Try part of a name, "type:ClassName" for members of that type, or "help:words" to search the descriptions.`,
    );
  const lines = fitting(page.map(hitLine));
  const more = hits.length > offset + lines.length;
  const intro = dotted
    ? `"${query}" is not a member; the closest matches:`
    : `Matches for "${query}", best first:`;
  return answer(
    [
      intro,
      ...lines.map((l) => `  ${l}`),
      "",
      more
        ? `Matches ${offset + 1}–${offset + lines.length}; for more, pass offset: ${offset + lines.length}.`
        : `Look up a class by its name, or a member as "Class.member", for its detail.`,
    ].join("\n"),
  );
}
