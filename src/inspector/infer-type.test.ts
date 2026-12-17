import { describe, expect, it } from "vite-plus/test";
import type { RawType, TypeRef } from "../../types/dictionary";
import {
  helpRange,
  inferType,
  labelledClauseTokens,
  parentTokens,
  resolveToken,
} from "./infer-type";

// Help texts are verbatim from InDesign 21.6's dictionary.
const classes = new Set([
  "Story",
  "PageItem",
  "Oval",
  "Rectangle",
  "Polygon",
  "UIColors",
  "NothingEnum",
  "Swatch",
  "AnchorPoint",
  "CoordinateSpaces",
  "Document",
  "Spread",
  "MasterSpread",
  "Application",
  "TextFrame",
  "ParagraphStyle",
]);
const enums = new Set(["UIColors", "NothingEnum", "AnchorPoint", "CoordinateSpaces"]);
const infer = (help: string, raw: RawType, name = "x") => inferType({ name, help, raw, classes });
const prop = (help: string, raw: RawType, access: "readonly" | "readwrite" = "readwrite") =>
  inferType({ name: "x", help, raw, classes, access, enums });
const names = (refs: TypeRef[] | undefined) => refs?.map((r) => r.name);

const clauseTokens = (help: string) => labelledClauseTokens(help)?.flatMap((c) => c.tokens) ?? null;

describe("clauseTokens", () => {
  it("splits one clause on commas and 'or', up to its full stop", () => {
    expect(
      clauseTokens(
        "A reference to the assigned story. Can return: Story, PageItem, Oval, Rectangle or Polygon.",
      ),
    ).toEqual(["Story", "PageItem", "Oval", "Rectangle", "Polygon"]);
  });

  it("reads every clause when several follow one another, and drops (Optional)", () => {
    expect(
      clauseTokens(
        "The swatch. Can accept: Swatch or String. Can also accept: NothingEnum enumerator. (Optional)",
      ),
    ).toEqual(["Swatch", "String", "NothingEnum enumerator"]);
  });

  it("keeps a decimal inside a range, not cutting at its point", () => {
    expect(clauseTokens("Opacity. Can return: Array of 2 Reals (0.0 - 1.0) or String.")).toEqual([
      "Array of 2 Reals (0.0 - 1.0)",
      "String",
    ]);
  });

  it("keeps an 'Ordered array containing …' tuple whole, commas included", () => {
    expect(
      clauseTokens(
        "The coordinate space. Can accept: Ordered array containing coordinateSpace:CoordinateSpaces enumerator, boundsKind:BoundingBoxLimits enumerator.",
      ),
    ).toEqual([
      "Ordered array containing coordinateSpace:CoordinateSpaces enumerator, boundsKind:BoundingBoxLimits enumerator",
    ]);
  });

  it("never splits inside parentheses (review r-muyklxin)", () => {
    expect(
      clauseTokens(
        "The width. Can accept: Measurement Unit (Number or String) or NothingEnum enumerator.",
      ),
    ).toEqual(["Measurement Unit (Number or String)", "NothingEnum enumerator"]);
  });

  it("is null for a help text with no clause", () => {
    expect(clauseTokens("The attribute's value.")).toBeNull();
    expect(clauseTokens("")).toBeNull();
    expect(clauseTokens("This method can return early.")).toBeNull();
  });
});

describe("parentTokens", () => {
  it("reads 'The parent of the X (a A, B or C).'", () => {
    expect(parentTokens("The parent of the Page (a Spread or MasterSpread).")).toEqual([
      "Spread",
      "MasterSpread",
    ]);
  });

  it("is null when the pattern does not match, never the whole help as one type (CC3-F58 defect 4)", () => {
    expect(parentTokens("The parent of the object.")).toBeNull();
    expect(parentTokens("Some unrelated help (a note).")).toBeNull();
  });
});

describe("resolveToken", () => {
  it("resolves a class and a primitive", () => {
    expect(resolveToken("Story", classes)).toEqual({
      name: "Story",
      isArray: false,
      kind: "class",
    });
    expect(resolveToken("Long Integer", classes)).toEqual({
      name: "Long Integer",
      isArray: false,
      kind: "primitive",
    });
    expect(resolveToken("JavaScript Function", classes)).toMatchObject({ name: "Function" });
  });

  it("drops 'enumerator(s)' and singularises plurals", () => {
    expect(resolveToken("AnchorPoint enumerators", classes)).toMatchObject({ name: "AnchorPoint" });
    expect(resolveToken("Long Integers", classes)).toMatchObject({ name: "Long Integer" });
    expect(resolveToken("Array of Swatches", classes)).toMatchObject({
      name: "Swatch",
      isArray: true,
    });
  });

  it("reads an array, its length, its nesting and its range", () => {
    expect(resolveToken("Array of 3 Reals (0 - 255)", classes)).toEqual({
      name: "Real",
      isArray: true,
      count: 3,
      range: "0 - 255",
      kind: "primitive",
    });
    expect(resolveToken("Array of Arrays of 2 Reals", classes)).toMatchObject({
      name: "Real",
      isArray: true,
      arrayOfArrays: true,
      count: 2,
    });
    expect(resolveToken("Unit (0 - 8640 points)", classes)).toMatchObject({
      name: "Unit",
      range: "0 - 8640 points",
    });
  });

  it("reads a type followed by a note in words, and keeps a numeric range as the range", () => {
    expect(resolveToken("Measurement Unit (Number or String)", classes)).toEqual({
      name: "Measurement Unit",
      isArray: false,
      kind: "primitive",
    });
    expect(resolveToken("Real (0 - 100)", classes)).toMatchObject({
      name: "Real",
      range: "0 - 100",
    });
    expect(resolveToken("Widget (Number or String)", classes)).toBeNull();
  });

  it("is null for anything it does not know: never a guess", () => {
    expect(resolveToken("Property Name/Value Pairs", classes)).toBeNull();
    expect(resolveToken("UIDBasedObject", classes)).toBeNull();
    expect(resolveToken("Ordered array containing key:String, value:String", classes)).toBeNull();
    expect(resolveToken("", classes)).toBeNull();
    expect(resolveToken("enumerator", classes)).toBeNull();
  });
});

describe("inferType", () => {
  it("resolves an `any` from its Can-return clause: the union, every token known", () => {
    const t = infer(
      "The color of the assignment's frames. Can return: Array of 3 Reals (0 - 255) or UIColors enumerator or NothingEnum enumerator.",
      { t: "varies=any" },
    );
    expect(t.inferred).toBe("full");
    expect(t.declared).toBe("varies=any");
    expect(t.union.map((r) => r.name)).toEqual(["Real", "UIColors", "NothingEnum"]);
    expect(t.unresolved).toBeUndefined();
  });

  it("adds what a typed member also accepts to its declared type, without repeating it", () => {
    const t = infer(
      "The file path (colon delimited on the Mac OS). Can also accept: File or String.",
      { t: "string" },
    );
    expect(t.declared).toBe("String");
    expect(t.union.map((r) => r.name)).toEqual(["String", "File"]);
    expect(t.inferred).toBe("full");
  });

  it("keeps what does not resolve as text, and says so (partial)", () => {
    const t = infer(
      "Properties. Can return: Array of Arrays of Property Name/Value Pairs or NothingEnum enumerator.",
      { t: "varies=any" },
    );
    expect(t.inferred).toBe("partial");
    expect(t.union.map((r) => r.name)).toEqual(["NothingEnum"]);
    expect(t.unresolved).toEqual(["Array of Arrays of Property Name/Value Pairs"]);
  });

  it("leaves an `any` with no clause as `any` (none), with an empty union", () => {
    const t = infer("The attribute's value.", { t: "varies=any" });
    expect(t).toMatchObject({ declared: "varies=any", inferred: "none", union: [] });
  });

  it("reads the declared type alone when the help adds nothing", () => {
    expect(infer("If true, the item is locked.", { t: "bool" })).toEqual({
      declared: "Boolean",
      isArray: false,
      union: [{ name: "Boolean", isArray: false, kind: "primitive" }],
      inferred: "declared",
    });
    expect(infer("The document.", { t: "Document", ar: 1 }).union).toEqual([
      { name: "Document", isArray: true, kind: "class" },
    ]);
  });

  it("gives a method that returns nothing no type at all", () => {
    expect(infer("Deletes the item.", { t: "undefined" })).toMatchObject({
      declared: "undefined",
      union: [],
      inferred: "declared",
    });
  });

  it("reads a Measurement Unit as Number or String", () => {
    const t = infer("The width.", { t: "Measurement Unit (Number or String)=any" });
    expect(t).toMatchObject({
      declared: "Measurement Unit",
      measurementUnit: true,
      inferred: "declared",
    });
    expect(t.union.map((r) => r.name)).toEqual(["Number", "String"]);
  });

  it("reads `parent` from its own pattern, and only when it matches", () => {
    const t = infer(
      "The parent of the Page (a Spread or MasterSpread).",
      { t: "varies=any" },
      "parent",
    );
    expect(t.inferred).toBe("full");
    expect(t.union.map((r) => r.name)).toEqual(["Spread", "MasterSpread"]);
    expect(
      infer("The parent of the Page (a Spread or MasterSpread).", { t: "varies=any" }).inferred,
    ).toBe("none");
    expect(infer("The parent object.", { t: "varies=any" }, "parent").inferred).toBe("none");
  });

  it("drops InDesign's internal base classes: no script class, never 'did not resolve'", () => {
    // Verbatim shape of Event.parent in 20.5.5, shortened.
    const t = infer(
      "The parent of the Event (a Object, UIDBasedObject, Document, IDBasedObject, NonIDBasedObject, RootObject or Application).",
      { t: "varies=any" },
      "parent",
    );
    expect(t.inferred).toBe("full");
    expect(t.unresolved).toBeUndefined();
    expect(names(t.union)).toEqual(["Object", "Document", "Application"]);
    const other = infer(
      "The parent of the Event (a Object, UIDBasedObject or SomethingElse).",
      { t: "varies=any" },
      "parent",
    );
    expect(other.inferred).toBe("partial");
    expect(other.unresolved).toEqual(["SomethingElse"]);
    // A name the class list has is a class, even if it is spelt like one of them.
    const known = inferType({
      name: "parent",
      help: "The parent of the X (a RootObject).",
      raw: { t: "varies=any" },
      classes: new Set([...classes, "RootObject"]),
    });
    expect(names(known.union)).toEqual(["RootObject"]);
  });

  it("takes bounds from the XML, else a plain '(Range: A to B)' in the help", () => {
    expect(infer("Tint.", { t: "number", mn: "0", mx: "100" })).toMatchObject({ min: 0, max: 100 });
    expect(
      infer("The solidity value of the ink. (Range: 0.0 to 1.0)", { t: "number" }),
    ).toMatchObject({
      min: 0,
      max: 1,
    });
    const t = infer(
      "The black width. (Range depends on unit. For points: 0.0 to 8.0; picas: 0p0 to 0p8)",
      { t: "Measurement Unit (Number or String)=any" },
    );
    expect(t.min).toBeUndefined();
    expect(t.max).toBeUndefined();
    expect(infer("x", { t: "number", mn: "", mx: "abc" }).max).toBeUndefined();
  });
});

describe("labelledClauseTokens", () => {
  it("keeps each clause's label", () => {
    expect(
      labelledClauseTokens(
        "The swatch. Can return: Swatch or NothingEnum enumerator. Can also accept: String.",
      ),
    ).toEqual([
      { label: "return", tokens: ["Swatch", "NothingEnum enumerator"] },
      { label: "also accept", tokens: ["String"] },
    ]);
    expect(labelledClauseTokens("The swatch.")).toBeNull();
  });
});

// Help texts from InDesign 2025's dictionary; the reads they model are CC3-F75's.
describe("a property's read and write sides", () => {
  it("reads Can return, and keeps what only a write takes apart", () => {
    const t = prop(
      "The swatch applied to the fill of the CharacterStyle. Can return: Swatch or NothingEnum enumerator. Can also accept: String.",
      { t: "varies=any" },
    );
    expect(names(t.union)).toEqual(["Swatch", "NothingEnum", "null"]);
    expect(names(t.accepts)).toEqual(["String"]);
    expect(t.inferred).toBe("full");
  });

  it("adds null after NothingEnum only where an object is read, never to a scalar or an enum", () => {
    expect(
      names(prop("Size. Can return: Real or NothingEnum enumerator.", { t: "any" }).union),
    ).toEqual(["Real", "NothingEnum"]);
    expect(
      names(
        prop("Colour. Can return: UIColors enumerator or NothingEnum enumerator.", { t: "any" })
          .union,
      ),
    ).toEqual(["UIColors", "NothingEnum"]);
    // An object with no NothingEnum in its reads: the help gives no hint (silent nulls).
    expect(names(prop("The story.", { t: "Story" }).union)).toEqual(["Story"]);
  });

  it("never reads what only Can also accept names: appliedMaster takes NothingEnum, reads a master", () => {
    const t = prop(
      "The master spread applied to the Page. Can also accept: NothingEnum enumerator.",
      {
        t: "MasterSpread",
      },
    );
    expect(names(t.union)).toEqual(["MasterSpread"]);
    expect(names(t.accepts)).toEqual(["NothingEnum"]);
  });

  it("the find/change preferences: read a name, take the style too", () => {
    const t = prop(
      "The paragraph style to find. Can return: String or NothingEnum enumerator. Can also accept: ParagraphStyle.",
      { t: "varies=any" },
    );
    expect(names(t.union)).toEqual(["String", "NothingEnum"]);
    expect(names(t.accepts)).toEqual(["ParagraphStyle"]);
  });

  it("gives a read-only property no write side, and repeats no read type as a write one", () => {
    const ro = prop("The file path. Can also accept: File.", { t: "string" }, "readonly");
    expect(ro.accepts).toBeUndefined();
    expect(names(ro.union)).toEqual(["String"]);
    const same = prop("The swatch. Can return: Swatch. Can also accept: Swatch or String.", {
      t: "varies=any",
    });
    expect(names(same.accepts)).toEqual(["String"]);
    const none = prop("The swatch. Can return: Swatch. Can also accept: Swatch.", {
      t: "varies=any",
    });
    expect(none.accepts).toBeUndefined();
  });

  it("keeps an unresolved write type as text, never guessed", () => {
    const t = prop("The value. Can also accept: Widget Thing.", { t: "string" });
    expect(t).toMatchObject({ inferred: "partial", unresolved: ["Widget Thing"] });
    expect(t.accepts).toBeUndefined();
  });

  it("an argument and a method return stay one union, as before", () => {
    const arg = infer(
      "The swatch. Can accept: Swatch or String. Can also accept: NothingEnum enumerator.",
      {
        t: "any",
      },
    );
    expect(names(arg.union)).toEqual(["Swatch", "String", "NothingEnum"]);
    expect(arg.accepts).toBeUndefined();
  });
});

describe("helpRange", () => {
  it("reads a numeric range and refuses anything else", () => {
    expect(helpRange("(Range: -180 to 180)")).toEqual({ min: -180, max: 180 });
    expect(helpRange("The range of pages.")).toBeNull();
    expect(helpRange("(Range: 0p0 to 0p8)")).toBeNull();
  });
});
