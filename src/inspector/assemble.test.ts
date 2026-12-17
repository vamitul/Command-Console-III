import { describe, expect, it } from "vite-plus/test";
import type { RawClass, RawClassError, RawList } from "../../types/dictionary";
import { DICTIONARY_FORMAT } from "../../types/dictionary";
import { assembleDictionary, classListHash } from "./assemble";

// A small dictionary in the engine's raw shape (dict-engine.ts), from InDesign 21.6's own entries.
const list: RawList = {
  appName: "Adobe InDesign",
  appVersion: "21.6.0.57",
  domName: "21.4",
  domTime: "9-7-2026 19:29:54",
  classes: ["Page", "Pages", "Spread", "Justification", "Swatch", "Color", "Broken"],
  toc: [{ title: "Layout Suite", ref: "Page", topics: [{ title: "Page", ref: "Page" }] }],
};
const records: (RawClass | RawClassError)[] = [
  {
    n: "Page",
    h: "A page.",
    dy: 1,
    p: [
      {
        n: "parent",
        h: "The parent of the Page (a Spread or MasterSpread).",
        k: "readonly",
        t: "varies=any",
      },
      {
        n: "appliedSwatch",
        h: "The swatch. Can also accept: String.",
        k: "readwrite",
        t: "Swatch",
      },
      { n: "name", h: "The name.", k: "readonly", t: "string" },
    ],
    m: [
      {
        n: "duplicate",
        h: "Duplicates the page.",
        k: "method",
        t: "Page",
        args: [
          { n: "to", h: "The location. (Optional)", t: "varies=any" },
          { n: "reference", h: "The reference.", t: "Spread", o: 1, v: "" },
        ],
      },
      { n: "remove", h: "Deletes the Page.", k: "method", t: "undefined" },
    ],
    sp: [],
    sm: [],
  },
  {
    n: "Pages",
    h: "A collection of pages.",
    p: [{ n: "length", h: "The number of objects in the collection.", k: "readonly", t: "number" }],
    m: [
      { n: "everyItem", h: "Returns every Page in the collection.", k: "method", t: "Page", ar: 1 },
      { n: "item", h: "Returns the Page.", k: "method", t: "Page" },
    ],
    sp: [],
    sm: [],
  },
  {
    n: "Spread",
    h: "A spread.",
    p: [{ n: "pages", h: "A collection of pages.", k: "readonly", t: "Pages" }],
    m: [],
    sp: [],
    sm: [],
  },
  {
    n: "Justification",
    h: "Paragraph justification.",
    en: 1,
    p: [],
    m: [],
    sp: [
      { n: "LEFT_ALIGN", h: "Left align.", k: "readonly", t: "number", v: "1818584692" },
      { n: "CENTER_ALIGN", h: "Center align.", k: "readonly", t: "number", v: "1667591796" },
    ],
    sm: [],
  },
  { n: "Swatch", h: "A swatch.", p: [], m: [], sp: [], sm: [] },
  { n: "Color", h: "A color.", sc: "Swatch", p: [], m: [], sp: [], sm: [] },
  { n: "Broken", err: "not in the dictionary" },
];

const dict = () => assembleDictionary(list, records);
const cls = (name: string) => dict().classes.find((c) => c.name === name)!;

describe("assembleDictionary", () => {
  it("carries the format, the app and the class-list hash, the TOC as given", () => {
    const d = dict();
    expect(d.format).toBe(DICTIONARY_FORMAT);
    expect(d.app).toEqual({ name: "Adobe InDesign", version: "21.6.0.57" });
    expect(d.classListHash).toBe(classListHash(list.classes));
    expect(d.toc).toEqual(list.toc);
  });

  it("keeps the class order and each member list's declared order", () => {
    expect(dict().classes.map((c) => c.name)).toEqual([
      "Page",
      "Pages",
      "Spread",
      "Justification",
      "Swatch",
      "Color",
    ]);
    expect(cls("Page").properties.map((m) => m.name)).toEqual(["parent", "appliedSwatch", "name"]);
    // Enum values as declared, not sorted (CENTER_ALIGN would sort first).
    expect(cls("Justification").staticProperties.map((m) => [m.name, m.value])).toEqual([
      ["LEFT_ALIGN", "1818584692"],
      ["CENTER_ALIGN", "1667591796"],
    ]);
  });

  it("sends a class the engine could not read to `failed`, not into `classes`", () => {
    expect(dict().failed).toEqual([{ n: "Broken", err: "not in the dictionary" }]);
    expect(dict().classes.some((c) => c.name === "Broken")).toBe(false);
  });

  it("tells a class, an enum and a collection apart; a collection's base class is everyItem's type", () => {
    expect(cls("Page").kind).toBe("class");
    expect(cls("Justification").kind).toBe("enum");
    expect(cls("Pages")).toMatchObject({ kind: "collection", baseClass: "Page" });
    // An everyItem whose type is not a class of this dictionary names no base class (negative).
    const odd = assembleDictionary({ ...list, classes: ["Things"] }, [
      {
        n: "Things",
        h: "",
        p: [],
        m: [{ n: "everyItem", h: "", k: "method", t: "varies=any" }],
        sp: [],
        sm: [],
      },
    ]).classes[0];
    expect(odd.kind).toBe("collection");
    expect(odd.baseClass).toBeUndefined();
    // A collection keeps its `length` (CC3-F58 defect 1).
    expect(cls("Pages").properties.map((m) => m.name)).toEqual(["length"]);
  });

  it("splits help into its description, full stop kept (CC3-F58 defect 3), and supplements", () => {
    expect(cls("Page").properties[1]).toMatchObject({
      help: "The swatch.",
      supplements: [{ kind: "types", label: "Can also accept", text: "String." }],
    });
    // The type is still read from the dictionary's own text: a write side here.
    expect(cls("Page").properties[1].type.union.map((r) => r.name)).toEqual(["Swatch"]);
    expect(cls("Page").properties[1].type.accepts?.map((r) => r.name)).toEqual(["String"]);
    expect(cls("Page").properties[0]).not.toHaveProperty("supplements");
  });

  it("knows the enums from the records: null joins an empty object read, never an enum's", () => {
    const empty = { m: [], sp: [], sm: [] };
    const d = assembleDictionary(
      { ...list, classes: ["Thing", "Swatch", "Justification", "NothingEnum"] },
      [
        {
          n: "Thing",
          h: "",
          ...empty,
          p: [
            {
              n: "fill",
              h: "Fill. Can return: Swatch or NothingEnum enumerator.",
              k: "readwrite",
              t: "any",
            },
            {
              n: "just",
              h: "J. Can return: Justification enumerator or NothingEnum enumerator.",
              k: "readwrite",
              t: "any",
            },
          ],
          m: [
            {
              n: "find",
              h: "Finds. Can return: Swatch or NothingEnum enumerator.",
              k: "method",
              t: "any",
            },
          ],
        },
        { n: "Swatch", h: "", p: [], ...empty },
        { n: "Justification", h: "", en: 1, p: [], ...empty },
        { n: "NothingEnum", h: "", en: 1, p: [], ...empty },
      ],
    );
    const thing = d.classes[0];
    expect(thing.properties.map((p) => p.type.union.map((r) => r.name))).toEqual([
      ["Swatch", "NothingEnum", "null"],
      ["Justification", "NothingEnum"],
    ]);
    // A method's return is not a property: no null by this rule.
    expect(thing.methods[0].type.union.map((r) => r.name)).toEqual(["Swatch", "NothingEnum"]);
  });

  it("keeps the dynamic flag, the superclass and the array flag", () => {
    expect(cls("Page").dynamic).toBe(true);
    expect(cls("Pages").dynamic).toBeUndefined();
    expect(cls("Color").superClass).toBe("Swatch");
    expect(cls("Pages").methods[0].type).toMatchObject({
      isArray: true,
      union: [{ name: "Page", isArray: true }],
    });
  });

  it("builds methods with their arguments, optional from @optional or (Optional), defaults kept", () => {
    const dup = cls("Page").methods[0];
    expect(dup.access).toBe("method");
    expect(dup.arguments).toEqual([
      expect.objectContaining({ name: "to", optional: true }),
      expect.objectContaining({ name: "reference", optional: true, defaultValue: "" }),
    ]);
    expect(dup.arguments![0].defaultValue).toBeUndefined();
    expect(cls("Page").methods[1]).toMatchObject({ name: "remove", arguments: [] });
  });
});

describe("relations (CC3-F58 defect 6)", () => {
  it("lists subclasses by the superclass", () => {
    expect(cls("Swatch").relations.subclasses).toEqual(["Color"]);
    expect(cls("Color").relations.subclasses).toEqual([]);
  });

  it("finds 'returned by' through a class-typed return, array returns included", () => {
    expect(cls("Page").relations.returnedBy).toEqual([
      { className: "Page", member: "duplicate" },
      { className: "Pages", member: "everyItem" },
      { className: "Pages", member: "item" },
    ]);
  });

  it("finds 'member of' through a class-typed property, however late it comes in the class", () => {
    // CC II stopped at a class's first primitive-typed member; `pages` follows none here, and
    // `appliedSwatch` comes after `parent`.
    expect(cls("Pages").relations.memberOf).toEqual([{ className: "Spread", member: "pages" }]);
    expect(cls("Swatch").relations.memberOf).toEqual([
      { className: "Page", member: "appliedSwatch" },
    ]);
  });

  it("leaves `parent` and primitives out", () => {
    expect(cls("Spread").relations.memberOf).toEqual([]);
    expect(cls("Justification").relations).toEqual({
      subclasses: [],
      returnedBy: [],
      memberOf: [],
    });
  });
});

describe("classListHash", () => {
  it("is stable, and changes when a class is added, removed or renamed", () => {
    const base = classListHash(["A", "B", "C"]);
    expect(classListHash(["A", "B", "C"])).toBe(base);
    expect(classListHash(["A", "B", "C", "D"])).not.toBe(base);
    expect(classListHash(["A", "B"])).not.toBe(base);
    expect(classListHash(["A", "B", "Cx"])).not.toBe(base);
    // Joined with a separator, so ["AB"] is not ["A", "B"].
    expect(classListHash(["AB"])).not.toBe(classListHash(["A", "B"]));
    expect(base).toMatch(/^[0-9a-f]{14}$/);
  });
});
