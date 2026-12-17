import { Fragment, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type {
  Argument,
  ClassKind,
  HelpText,
  Member,
  TypeInfo,
  TypeRef,
} from "../../../../types/dictionary";
import { InspectorLink } from "../console/InspectorLink";
import { IconChevron, useInspector } from "./chrome";
import { correctionTitle, LOCATION } from "./corrections";
import { FilterField } from "./fields";
import { helpTexts } from "./model";

const KIND_COLOUR: Record<ClassKind, string> = {
  class: "text-value-native",
  enum: "text-value-enum",
  collection: "text-value-collection",
};

const KIND_TAG: Record<ClassKind, { label: string; title: string; fill: string }> = {
  class: { label: "N", title: "Native object", fill: "bg-value-native/10" },
  collection: { label: "C", title: "Collection", fill: "bg-value-collection/10" },
  enum: { label: "E", title: "Enumeration", fill: "bg-value-enum/10" },
};

/**
 * `C` stands for a collection, never for a class. The glyph has a tinted fill because a thin
 * outline is hard to read when small or on a scaled monitor.
 */
export function KindGlyph({ kind, className }: { kind: ClassKind; className?: string }) {
  const tag = KIND_TAG[kind];
  return (
    <span
      title={tag.title}
      className={cn(
        "inline-flex shrink-0 items-center justify-center w-[1.5em] py-px rounded-xs",
        "font-sans text-xs leading-none whitespace-nowrap",
        tag.fill,
        KIND_COLOUR[kind],
        className,
      )}
    >
      {tag.label}
    </span>
  );
}

/** An enum gets the console's hover card, which shows its values on the spot. */
export function ClassLink({
  name,
  member,
  showBase = true,
  className,
}: {
  name: string;
  member?: string;
  showBase?: boolean;
  className?: string;
}) {
  const { model, nav } = useInspector();
  const cls = model.byName.get(name);
  if (!cls) return <span className={className}>{name}</span>;
  if (cls.kind === "enum" && member === undefined)
    return (
      <InspectorLink to={{ cls: name }}>
        <span className={cn(KIND_COLOUR.enum, className)}>{name}</span>
      </InspectorLink>
    );
  return (
    <>
      <a
        role="link"
        tabIndex={0}
        title={cls.help}
        onClick={(e) => {
          e.stopPropagation();
          nav.go({ cls: name, member });
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.stopPropagation();
            nav.go({ cls: name, member });
          }
        }}
        className={cn(
          "cursor-pointer hover:underline underline-offset-2",
          KIND_COLOUR[cls.kind],
          className,
        )}
      >
        {name}
      </a>
      {showBase && cls.kind === "collection" && cls.baseClass && (
        <span className="text-text-700">
          {" ("}
          <ClassLink name={cls.baseClass} showBase={false} />
          {")"}
        </span>
      )}
    </>
  );
}

const WORD = /[A-Za-z][A-Za-z0-9]*/g;

/** From this many types on, a union or a list of class names in help is summarised. */
export const UNION_SUMMARY_MIN = 11;

const RUN_SEPARATOR = /^(?:,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+)$/;

export type HelpPart =
  | { kind: "text"; text: string }
  /** `lead` is the article before the list ("a ", "an "), which is not shown while it is folded. */
  | { kind: "run"; names: string[]; text: string; lead?: string };

/**
 * Sets apart each long run of type names, which is how the help restates a union, so it can fold
 * into a count. A run can hold names that the dictionary lacks, as long as most are
 * classes.
 */
export function helpParts(text: string, isClass: (name: string) => boolean): HelpPart[] {
  const words = [...text.matchAll(WORD)].filter((m) => /^[A-Z]/.test(m[0]));
  const out: HelpPart[] = [];
  let last = 0;
  let i = 0;
  while (i < words.length) {
    let j = i;
    while (
      j + 1 < words.length &&
      RUN_SEPARATOR.test(text.slice(words[j].index + words[j][0].length, words[j + 1].index))
    )
      j++;
    const run = words.slice(i, j + 1);
    if (
      run.length >= UNION_SUMMARY_MIN &&
      run.filter((m) => isClass(m[0])).length * 2 > run.length
    ) {
      const start = words[i].index;
      const end = words[j].index + words[j][0].length;
      const before = text.slice(last, start);
      const article = /\ban? $/.exec(before);
      const lead = article ? article[0] : undefined;
      const rest = lead ? before.slice(0, -lead.length) : before;
      if (rest) out.push({ kind: "text", text: rest });
      out.push({
        kind: "run",
        names: words.slice(i, j + 1).map((m) => m[0]),
        text: text.slice(start, end),
        ...(lead && { lead }),
      });
      last = end;
    }
    i = j + 1;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

export function PlainHelp({ text }: { text: string }) {
  const { model } = useInspector();
  const parts = useMemo(() => helpParts(text, (n) => model.byName.has(n)), [text, model]);
  return (
    <>
      {parts.map((p, i) =>
        p.kind === "text" ? (
          <Fragment key={i}>{p.text}</Fragment>
        ) : (
          <span key={i} className="px-[0.35em] rounded-xs bg-widget-background-500 text-text-600">
            {p.names.length} types
          </span>
        ),
      )}
    </>
  );
}

function HelpRun({ names, lead }: { names: string[]; lead?: string }) {
  const [open, setOpen] = useState(false);
  if (open)
    return (
      <>
        {lead}
        {names.map((n, i) => (
          <Fragment key={i}>
            {i > 0 && (i === names.length - 1 ? " or " : ", ")}
            <ClassLink name={n} showBase={false} />
          </Fragment>
        ))}{" "}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(false);
          }}
          className="px-[0.35em] rounded-xs bg-widget-background-500 text-xs text-text-600 hover:text-text-500"
        >
          fold
        </button>
      </>
    );
  return (
    <button
      type="button"
      title={names.join(", ")}
      onClick={(e) => {
        e.stopPropagation();
        setOpen(true);
      }}
      className="px-[0.35em] rounded-xs bg-widget-background-500 text-text-600 hover:text-text-500"
    >
      {names.length} types
    </button>
  );
}

export function LinkedText({ text, className }: { text: string; className?: string }) {
  const { model } = useInspector();
  const parts = useMemo(() => helpParts(text, (n) => model.byName.has(n)), [text, model]);
  return (
    <span className={className}>
      {parts.map((p, i) =>
        p.kind === "text" ? (
          <LinkedRun key={i} text={p.text} />
        ) : (
          <HelpRun key={i} names={p.names} lead={p.lead} />
        ),
      )}
    </span>
  );
}

export function helpTitle({ help, supplements = [] }: HelpText): string {
  return helpTexts({ help, supplements }).filter(Boolean).join("\n");
}

/**
 * `plain` is for a list row: it has no links, and a long run of names shows as its count.
 */
export function HelpBlock({
  item,
  className,
  plain,
}: {
  item: HelpText;
  className?: string;
  plain?: boolean;
}) {
  return (
    <HelpParts
      item={item}
      className={className}
      text={(t) => (plain ? <PlainHelp text={t} /> : <LinkedText text={t} />)}
    />
  );
}

/**
 * The console's hover card uses this too, so it must not depend on the Inspector's context
 * (CC3-T68).
 */
export function HelpParts({
  item,
  className,
  text,
}: {
  item: HelpText;
  className?: string;
  text: (t: string) => ReactNode;
}) {
  const body = item.help;
  const supplements = item.supplements ?? [];
  return (
    <div className={cn("flex flex-col", className)}>
      {body && <div className="whitespace-pre-line">{text(body)}</div>}
      {supplements.length > 0 && (
        <div data-help-supplements className="flex flex-col gap-gui-xs text-[0.9em]">
          {/* The rule is short because a full-width one looks like the end of the item. */}
          {body && (
            <div
              data-help-rule
              aria-hidden
              className="w-[4em] mt-gui-xs mb-px border-t border-border-800"
            />
          )}
          {supplements.map((s, i) => (
            <p
              key={i}
              data-help-kind={s.kind}
              className={cn("m-0 whitespace-pre-line", s.kind === "note" && "italic")}
            >
              {/* Outside `text`, which would link `Note:` to the `Note` class. */}
              {s.label && <span className="text-text-700">{s.label}: </span>}
              {text(s.text)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function LinkedRun({ text }: { text: string }) {
  const { model, nav } = useInspector();
  const parts = useMemo(() => {
    const out: ReactNode[] = [];
    let last = 0;
    for (const m of text.matchAll(WORD)) {
      const cls = model.byName.get(m[0]);
      if (!cls) continue;
      out.push(text.slice(last, m.index));
      const name = m[0];
      out.push(
        <Fragment key={m.index}>
          <a
            role="link"
            tabIndex={0}
            title={cls.help}
            onClick={(e) => {
              e.stopPropagation();
              nav.go({ cls: name });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.stopPropagation();
                nav.go({ cls: name });
              }
            }}
            className="cursor-pointer underline decoration-dotted decoration-text-700 underline-offset-2 hover:text-accent-400 hover:decoration-solid"
          >
            {name}
          </a>
          {cls.kind === "collection" && cls.baseClass && (
            <span className="text-text-700"> ({cls.baseClass})</span>
          )}
        </Fragment>,
      );
      last = m.index + name.length;
    }
    out.push(text.slice(last));
    return out;
  }, [text, model, nav]);
  return <>{parts}</>;
}

/**
 * A Unit reads as a Number, and a write also takes a String with its own unit.
 */
export const UNIT_TITLE =
  'Not an InDesign class: a measurement. It reads as a Number, in the script\'s measurement unit; it can be set with a Number or with a String that has its own unit, such as "4mm" or "12pt".';
const UNIT_NAMES = new Set(["Unit", "Measurement Unit"]);

/** The "forms below" are in the argument's help, which corrections.ts writes. */
export const LOCATION_TITLE =
  "Not an InDesign class: a place on or around the item — an AnchorPoint, a point [x, y], or one of those with a bounds kind, a coordinate space or a page index, as the forms below say.";

const PRIMITIVE_COLOUR: Record<string, string> = {
  String: "text-value-string",
  Number: "text-value-number",
  Real: "text-value-number",
  Unit: "text-value-unitvalue",
  "Measurement Unit": "text-value-unitvalue",
  "Long Integer": "text-value-number",
  "Short Integer": "text-value-number",
  Integer: "text-value-number",
  Boolean: "text-value-boolean",
  boolean: "text-value-boolean",
  Object: "text-value-object",
  Array: "text-value-array",
  Function: "text-value-function",
  File: "text-value-file",
  Folder: "text-value-folder",
  NothingEnum: "text-value-null",
  null: "text-value-null",
};

/**
 * Every type that a write takes: the read types without `null`, then the write-only ones.
 * Returns null when nothing is write-only.
 */
export function writeTypes(type: TypeInfo): TypeRef[] | null {
  if (!type.accepts?.length) return null;
  return [
    ...type.union.filter((r) => !(r.kind === "primitive" && r.name === "null")),
    ...type.accepts,
  ];
}

function RefLabel({ r, brief }: { r: TypeRef; brief?: boolean }) {
  const suffix = r.arrayOfArrays ? `[${r.count ?? ""}][]` : r.isArray ? `[${r.count ?? ""}]` : "";
  if (r.tuple)
    return (
      <span className="whitespace-nowrap">
        <span className="text-text-700">[</span>
        {r.tuple.map((t, i) => (
          <Fragment key={i}>
            {i > 0 && <span className="text-text-700">, </span>}
            <RefLabel r={t} brief={brief} />
          </Fragment>
        ))}
        <span className="text-text-700">]</span>
      </span>
    );
  return (
    <span className="whitespace-nowrap">
      {r.kind === "class" ? (
        <ClassLink name={r.name} />
      ) : (
        <span
          className={PRIMITIVE_COLOUR[r.name] ?? "text-text-600"}
          title={
            UNIT_NAMES.has(r.name) ? UNIT_TITLE : r.name === LOCATION ? LOCATION_TITLE : undefined
          }
        >
          {r.name}
        </span>
      )}
      {suffix && <span className="text-text-700">{suffix}</span>}
      {r.range && !brief && <span className="text-text-700 text-xs"> {r.range}</span>}
    </span>
  );
}

/** Above this many types a brief union is cut short. */
export const UNION_BRIEF_MAX = 4;
const UNION_BRIEF_SHOWN = 3;

/** A long brief union shows its first three types and `+N`, which opens the rest in place. */
function UnionList({ refs, brief }: { refs: TypeRef[]; brief?: boolean }) {
  const [all, setAll] = useState(false);
  const cut = brief && !all && refs.length > UNION_BRIEF_MAX;
  const shown = cut ? refs.slice(0, UNION_BRIEF_SHOWN) : refs;
  return (
    <>
      {shown.map((r, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-text-700"> | </span>}
          <RefLabel r={r} brief={brief} />
        </Fragment>
      ))}
      {cut && (
        <>
          <span className="text-text-700"> | </span>
          <button
            type="button"
            title={`${refs.length - shown.length} more: ${refs
              .slice(shown.length)
              .map((r) => r.name)
              .join(", ")}`}
            onClick={(e) => {
              e.stopPropagation();
              setAll(true);
            }}
            onMouseDown={(e) => e.preventDefault()}
            className="px-[0.35em] rounded-xs font-sans text-xs text-text-600 bg-widget-background-500 hover:text-text-500"
          >
            +{refs.length - shown.length}
          </button>
        </>
      )}
    </>
  );
}

/**
 * A click opens the full list. When `brief` (a row, a signature), the click goes through to the
 * row, which opens the member's detail.
 */
function UnionSummary({
  refs,
  unresolved = [],
  owner,
  brief,
}: {
  refs: TypeRef[];
  /** Names in the help that the dictionary lacks. They are listed after the types. */
  unresolved?: string[];
  owner?: string;
  brief?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const name = specialUnion(owner);
  return (
    <>
      <button
        type="button"
        aria-expanded={brief ? undefined : open}
        title={brief ? `${refs.length} types: open the member for the list` : undefined}
        onClick={(e) => {
          if (brief) return;
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="inline-flex items-center gap-gui-xs px-[0.4em] rounded-xs font-sans text-xs whitespace-nowrap
          bg-widget-background-500 text-text-600 hover:text-text-500"
      >
        {name ? `${name} · ${refs.length}` : `any of ${refs.length} types`}
        {!brief && <IconChevron open={open} />}
      </button>
      {open && <UnionGrid refs={refs} unresolved={unresolved} />}
    </>
  );
}

function UnionGrid({ refs, unresolved }: { refs: TypeRef[]; unresolved: string[] }) {
  const [filter, setFilter] = useState("");
  const f = filter.trim().toLowerCase();
  const sorted = useMemo(
    () => [...refs].sort((a, b) => a.name.localeCompare(b.name, "en")),
    [refs],
  );
  const shown = f ? sorted.filter((r) => r.name.toLowerCase().includes(f)) : sorted;
  const loose = unresolved.filter((n) => !f || n.toLowerCase().includes(f));
  return (
    <span className="block mt-gui-sm font-sans">
      <FilterField
        value={filter}
        onChange={setFilter}
        title="Filter the types"
        className="max-w-[16em]"
      />
      <span className="block mt-gui-sm max-h-[22em] overflow-y-auto columns-[17em] gap-gui-xl text-xs">
        {shown.map((r, i) => (
          <span key={i} className="block break-inside-avoid font-mono [overflow-wrap:anywhere]">
            <RefLabel r={r} />
          </span>
        ))}
      </span>
      {loose.length > 0 && (
        <span
          className="block mt-gui-sm text-xs text-text-700"
          title="Named in the help, not in the dictionary"
        >
          Also named, not in the dictionary:{" "}
          <span className="font-mono text-text-600">{loose.join(", ")}</span>
        </span>
      )}
    </span>
  );
}

const SIDE_LABEL = "font-sans text-xs text-text-700";

function inferredTitleOf(type: TypeInfo): string | undefined {
  if (type.inferred === "full")
    return `Declared ${type.declared.replace("varies=", "")}; the types are read from the help text`;
  if (type.inferred === "partial")
    return `Declared ${type.declared.replace("varies=", "")}; part of the help text did not resolve: ${(type.unresolved ?? []).join(", ")}`;
  return undefined;
}

function boundsOf(type: TypeInfo): string | null {
  return type.min !== undefined || type.max !== undefined
    ? `[${type.min ?? ""} … ${type.max ?? ""}]`
    : null;
}

function AnyLabel({ type, className }: { type: TypeInfo; className?: string }) {
  return (
    <span
      className={cn("font-mono text-value-undefined", className)}
      title={
        type.unresolved?.length
          ? `Declared any; the help text names: ${type.unresolved.join(", ")}`
          : "No type given"
      }
    >
      any
      {type.isArray && <span className="text-text-700">[]</span>}
      {type.unresolved?.length ? <span className="text-text-700"> …</span> : null}
    </span>
  );
}

/**
 * `≈` marks a type that was read from the help text. A property that accepts more than it
 * returns shows both sides, each with its label. `side` draws only one of them, without
 * the label.
 */
export function TypeLabel({
  type,
  className,
  brief,
  owner,
  side,
}: {
  type: TypeInfo;
  className?: string;
  /** For a list row: leaves out the bounds and ranges, which the detail shows. */
  brief?: boolean;
  /** The `Class.member` whose type this is, to look up in SPECIAL_UNIONS. */
  owner?: string;
  side?: "returns" | "accepts";
}) {
  if (side === "accepts") {
    const w = writeTypes(type);
    const t = w ? { ...type, union: w, accepts: undefined, measurementUnit: undefined } : type;
    return <TypeLabel type={t} className={className} brief={brief} owner={owner} side="returns" />;
  }
  // Shown even though it returns nothing: technical documentation hides no type.
  if (type.declared === "undefined" && !type.union.length)
    return (
      <span className={cn("font-mono text-value-undefined", className)} title="Returns nothing">
        undefined
      </span>
    );
  const inferredTitle = inferredTitleOf(type);
  const bounds = boundsOf(type);
  if (type.inferred === "none" || !type.union.length)
    return <AnyLabel type={type} className={className} />;
  const write = side ? null : writeTypes(type);
  const refsView = (refs: TypeRef[]) =>
    refs.length >= UNION_SUMMARY_MIN ? (
      <UnionSummary refs={refs} unresolved={type.unresolved} owner={owner} brief={brief} />
    ) : (
      <UnionList refs={refs} brief={brief} />
    );
  return (
    <span className={cn("font-mono", className)}>
      {write && <span className={SIDE_LABEL}>returns </span>}
      {type.inferred !== "declared" && (
        <span className="text-text-700 mr-[0.2em]" title={inferredTitle}>
          ≈
        </span>
      )}
      {type.measurementUnit ? (
        <span className="text-value-unitvalue" title={UNIT_TITLE}>
          Unit{type.isArray && <span className="text-text-700">[]</span>}
        </span>
      ) : (
        refsView(type.union)
      )}
      {/* A summary lists the unresolved names itself. A short union only marks that some exist. */}
      {type.inferred === "partial" && type.union.length < UNION_SUMMARY_MIN && (
        <span className="text-text-700"> | …</span>
      )}
      {write && (
        <span data-write-types>
          <span className={SIDE_LABEL}> · accepts </span>
          {refsView(write)}
        </span>
      )}
      {bounds && !brief && <span className="text-text-700 text-xs"> {bounds}</span>}
    </span>
  );
}

/**
 * Hard-coded, so it does not know the types that third-party plugins add. The full list is still
 * one click away.
 */
const SPECIAL_UNIONS: Record<string, string> = {
  // The 417 classes with `eventListeners`, plus Object.
  "EventListener.parent": "any object with event listeners",
  "Event.parent": "any object with event listeners",
  // The same, plus the seven event and listener classes.
  "MutationEvent.parent": "any object with event listeners, an event or a listener",
};

export function specialUnion(owner: string | undefined): string | undefined {
  return owner === undefined ? undefined : SPECIAL_UNIONS[owner];
}

export function typeText(t: TypeInfo): string {
  const arr = t.isArray ? "[]" : "";
  if (t.declared === "undefined" && !t.union.length) return "undefined";
  if (t.measurementUnit) return `Unit${arr}`;
  if (t.inferred === "none" || !t.union.length) return `any${arr}`;
  const write = writeTypes(t);
  return write ? `returns ${refsText(t.union)} · accepts ${refsText(write)}` : refsText(t.union);
}

function refText(r: TypeRef): string {
  if (r.tuple) return `[${r.tuple.map(refText).join(", ")}]`;
  return (
    r.name + (r.arrayOfArrays ? `[${r.count ?? ""}][]` : r.isArray ? `[${r.count ?? ""}]` : "")
  );
}

function refsText(refs: TypeRef[]): string {
  if (refs.length >= UNION_SUMMARY_MIN) return `any of ${refs.length} types`;
  const names = refs.map(refText);
  return names.length > UNION_BRIEF_MAX
    ? [...names.slice(0, UNION_BRIEF_MAX - 1), `+${names.length - UNION_BRIEF_MAX + 1}`].join(" | ")
    : names.join(" | ");
}

/**
 * Marks an item that CC3 corrected. The tooltip says why, and what InDesign's dictionary says
 * (CC3-T74).
 */
export function CorrectionMark({ item }: { item: Member | Argument }) {
  const title = correctionTitle(item, typeText);
  if (!title) return null;
  return (
    <span
      data-correction
      title={title}
      className="shrink-0 self-center cursor-help font-sans text-2xs leading-none px-[0.3em] py-[0.15em] rounded-xs border border-border-800 text-text-700"
    >
      CC3
    </span>
  );
}
