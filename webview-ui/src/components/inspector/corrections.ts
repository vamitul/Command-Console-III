import type {
  Argument,
  DictClass,
  Dictionary,
  HelpText,
  Member,
  Supplement,
  TypeInfo,
  TypeRef,
} from "../../../../types/dictionary";
import { helpTexts } from "./model";

/**
 * The Inspector shows the corrected text and type, and InDesign's own in a tooltip. The page
 * applies the corrections when it reads the dictionary, so the cache keeps InDesign's text
 * (CC3-T74).
 *
 * A key is `Class.member` or `Class.method(argument)`. `*` stands for any class, and `Class+` for a
 * class and its subclasses. `source` is the evidence for the correction.
 */
interface Fix {
  keys: string[];
  source: string;
  why: string;
  fix: (item: Member | Argument) => Partial<HelpText> & { type?: TypeInfo; obsolete?: true };
}

const prim = (name: string): TypeRef => ({ name, isArray: false, kind: "primitive" });
const cls = (name: string): TypeRef => ({ name, isArray: false, kind: "class" });

/** CC3's own name for the type of a place in `transform`, `resolve` and `resize`. */
export const LOCATION = "Location";

const LOCATION_FORMS: Supplement[] = [
  {
    kind: "grammar",
    label: "Forms",
    text: [
      "anchor · [anchor, bounds kind] · [anchor, bounds kind, coordinate space] — on the bounding box",
      "[[x, y], bounds kind] · [[x, y], bounds kind, coordinate space] — x and y as fractions of the bounding box",
      "[x, y] · [[x, y], coordinate space] — a point in a coordinate space",
      "[[x, y], page index] — a point on that page's rulers",
    ].join("\n"),
  },
  {
    kind: "aside",
    label: "Where",
    text: "anchor is an AnchorPoint, bounds kind a BoundingBoxLimits, coordinate space a CoordinateSpaces, and a page index a number.",
  },
];

const locationType = (t: TypeInfo): TypeInfo => ({
  declared: t.declared,
  isArray: false,
  union: [prim(LOCATION)],
  inferred: "declared",
});

const ORDERED_BOX =
  /Ordered array containing coordinateSpace:CoordinateSpaces enumerator, boundsKind:BoundingBoxLimits enumerator/;
const boxTuple: TypeRef = {
  name: "Array",
  isArray: false,
  kind: "primitive",
  tuple: [cls("CoordinateSpaces"), cls("BoundingBoxLimits")],
};

const withNull = (t: TypeInfo): TypeInfo =>
  t.union.some((r) => r.kind === "primitive" && r.name === "null")
    ? t
    : { ...t, union: [...t.union, prim("null")] };

export const FIXES: Fix[] = [
  {
    keys: ["*.transform(from)"],
    source: "CC3-F78",
    why: "InDesign's help calls it a temporary origin and lists its forms as a flat list of types",
    fix: (a) => ({
      help: "The origin of the transformation, the point that stays where it is: any location.",
      supplements: LOCATION_FORMS,
      type: locationType(a.type),
    }),
  },
  {
    keys: ["*.resolve(location)"],
    source: "CC3-F78",
    why: "InDesign's help lists its forms as a flat list of types",
    fix: (a) => ({
      help: "The location to resolve.",
      supplements: LOCATION_FORMS,
      type: locationType(a.type),
    }),
  },
  {
    keys: ["*.resize(from)"],
    source: "CC3-F78",
    why: "InDesign's help lists its forms as a flat list of types, its grammar in AppleScript's braces",
    fix: (a) => ({
      help: "The origin of the resize, the point that stays where it is: any location.",
      supplements: LOCATION_FORMS,
      type: locationType(a.type),
    }),
  },
  {
    keys: ["*.resize(in)", "*.reframe(in)"],
    source: "CC3-F71",
    why: "InDesign's help gives the array's type as prose",
    fix: (a) => ({
      supplements: (a.supplements ?? []).map((s) =>
        ORDERED_BOX.test(s.text)
          ? {
              ...s,
              text: s.text.replace(
                ORDERED_BOX,
                "an array [CoordinateSpaces, BoundingBoxLimits], in that order",
              ),
            }
          : s,
      ),
      type: {
        ...a.type,
        union: [...a.type.union, boxTuple],
        inferred: "full",
        unresolved: undefined,
      },
    }),
  },
  {
    keys: [
      "*.addEventListener(captures)",
      "*.removeEventListener(captures)",
      "EventListeners.add(captures)",
    ],
    source: "CC3-F71",
    why: "InDesign ignores it",
    fix: () => ({ obsolete: true }),
  },
  {
    keys: [
      "PageItem+.parentPage",
      "PageItem+.associatedXMLElement",
      "PageItem+.overriddenMasterPageItem",
      "TextFrame.nextTextFrame",
      "TextFrame.previousTextFrame",
      "Story.associatedXMLElement",
      "Story.itemLink",
      "Story.appliedNamedGrid",
      "Story.kentenFont",
      "Story.rubyFont",
      "Paragraph.kentenFont",
      "Paragraph.rubyFont",
      "Character.kentenFont",
      "Character.rubyFont",
      "ParagraphStyle.kentenFont",
      "ParagraphStyle.rubyFont",
      "Table.associatedXMLElement",
      "Cell.associatedXMLElement",
      "Page.appliedMaster",
      "Spread.appliedMaster",
      "MasterSpread.appliedMaster",
      "MasterSpread.primaryTextFrame",
      "TableStyle.headerRegionCellStyle",
      "TableStyle.footerRegionCellStyle",
      "TableStyle.leftColumnRegionCellStyle",
      "TableStyle.rightColumnRegionCellStyle",
      "Document.selectionKeyObject",
    ],
    source: "CC3-F75",
    why: "it reads null when empty, which InDesign's help does not say",
    fix: (m) => ({ type: withNull(m.type) }),
  },
];

interface Key {
  cls: string;
  subclasses: boolean;
  member: string;
  arg?: string;
}

const KEY = /^(\*|[A-Za-z]\w*)(\+?)\.(\w+)(?:\((\w+)\))?$/;

export function parseKey(key: string): Key | null {
  const m = KEY.exec(key);
  return m ? { cls: m[1], subclasses: m[2] === "+", member: m[3], arg: m[4] } : null;
}

function isA(cls: DictClass, k: Key, byName: Map<string, DictClass>): boolean {
  if (k.cls === "*") return true;
  if (!k.subclasses) return cls.name === k.cls;
  const seen = new Set<string>();
  for (
    let c: DictClass | undefined = cls;
    c && !seen.has(c.name);
    c = byName.get(c.superClass ?? "")
  ) {
    if (c.name === k.cls) return true;
    seen.add(c.name);
  }
  return false;
}

function corrected<T extends Member | Argument>(item: T, f: Fix): T {
  const out = f.fix(item);
  // After a first fix, `item` no longer has InDesign's text, so the original comes from that fix.
  const original = item.corrected ?? {
    why: "",
    help: { help: item.help, ...(item.supplements ? { supplements: item.supplements } : {}) },
    type: item.type,
  };
  return {
    ...item,
    ...(out.help !== undefined ? { help: out.help } : {}),
    ...(out.supplements !== undefined ? { supplements: out.supplements } : {}),
    ...(out.type ? { type: out.type } : {}),
    corrected: {
      ...original,
      why: original.why ? `${original.why}; ${f.why}` : f.why,
      ...(out.obsolete || original.obsolete ? { obsolete: true as const } : {}),
    },
  };
}

function fixMember(cls: DictClass, m: Member, byName: Map<string, DictClass>, keys: KeyedFix[]) {
  let out = m;
  for (const { k, f } of keys) {
    if (k.member !== m.name || !isA(cls, k, byName)) continue;
    if (k.arg === undefined) out = corrected(out, f);
    else if (out.arguments?.some((a) => a.name === k.arg))
      out = {
        ...out,
        arguments: out.arguments.map((a) => (a.name === k.arg ? corrected(a, f) : a)),
      };
  }
  return out;
}

interface KeyedFix {
  k: Key;
  f: Fix;
}

/**
 * Classes and members without a fix stay the same objects. If a correction fails, the dictionary is
 * returned as InDesign gave it, so the Inspector still opens.
 */
export function correctDictionary(dict: Dictionary, fixes: Fix[] = FIXES): Dictionary {
  try {
    const keys: KeyedFix[] = [];
    for (const f of fixes)
      for (const key of f.keys) {
        const k = parseKey(key);
        if (k) keys.push({ k, f });
      }
    const names = new Set(keys.map((x) => x.k.member));
    const byName = new Map(dict.classes.map((c) => [c.name, c]));
    const list = (c: DictClass, ms: Member[]) => {
      if (!ms.some((m) => names.has(m.name))) return ms;
      const out = ms.map((m) => (names.has(m.name) ? fixMember(c, m, byName, keys) : m));
      return out.every((m, i) => m === ms[i]) ? ms : out;
    };
    return {
      ...dict,
      classes: dict.classes.map((c) => {
        const properties = list(c, c.properties);
        const methods = list(c, c.methods);
        return properties === c.properties && methods === c.methods
          ? c
          : { ...c, properties, methods };
      }),
    };
  } catch (e) {
    console.warn("[cc3] The dictionary's corrections failed; showing it as InDesign gave it:", e);
    return dict;
  }
}

export function correctionTitle(item: Member | Argument, typeText: (t: TypeInfo) => string) {
  const c = item.corrected;
  if (!c) return undefined;
  const said = helpTexts(c.help).filter(Boolean).join("\n");
  return `Corrected by Command Console: ${c.why}.\n\nInDesign's dictionary says:\n${said}\nType: ${typeText(c.type)}`;
}
