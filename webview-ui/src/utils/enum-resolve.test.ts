import { describe, expect, it } from "vite-plus/test";
import {
  candidatesOf,
  echoOf,
  hasGuess,
  hintsOf,
  NO_HINT,
  resolveEnum,
  rootScope,
  type Classes,
} from "./enum-resolve";
import type { Envelope } from "../../../types/messages";
import type { ClassKind, DictClass, Member } from "../../../types/dictionary";
import type { ResultPath } from "../../../types/messages";

// A dictionary shaped as InDesign 2025's, cut to what the cases need.
const typed = (name: string, types: string[], access: Member["access"] = "readwrite"): Member => ({
  name,
  access,
  help: "",
  type: {
    declared: types[0],
    isArray: false,
    union: types.map((t) => ({ name: t, isArray: false, kind: "class" as const })),
    inferred: "declared",
  },
});

function cls(
  name: string,
  kind: ClassKind,
  parts: { properties?: Member[]; methods?: Member[]; baseClass?: string; uses?: number } = {},
): DictClass {
  return {
    name,
    kind,
    help: "",
    baseClass: parts.baseClass,
    properties: parts.properties ?? [],
    methods: parts.methods ?? [],
    staticProperties: [],
    staticMethods: [],
    relations: {
      subclasses: [],
      returnedBy: [],
      memberOf: Array.from({ length: parts.uses ?? 0 }, () => ({ className: "X", member: "x" })),
    },
  };
}

const CLASSES: Classes = new Map(
  [
    cls("Application", "class", {
      properties: [
        typed("activeDocument", ["Document"]),
        typed("activeWindow", ["Window", "LayoutWindow", "StoryWindow"]),
      ],
    }),
    cls("Window", "class"),
    cls("StoryWindow", "class"),
    cls("LayoutWindow", "class", { properties: [typed("activePage", ["Page"])] }),
    cls("Document", "class", {
      properties: [
        typed("documentPreferences", ["DocumentPreference"]),
        typed("pages", ["Pages"]),
        typed("links", ["Links"]),
      ],
    }),
    cls("Pages", "collection", { baseClass: "Page", methods: [typed("item", ["Page"], "method")] }),
    cls("Links", "collection", { baseClass: "Link" }),
    cls("Page", "class", { properties: [typed("side", ["PageSideOptions"])] }),
    cls("Link", "class", { properties: [typed("status", ["LinkStatus"])] }),
    cls("BookContent", "class", { properties: [typed("status", ["BookContentStatus"])] }),
    cls("DocumentPreference", "class", {
      properties: [typed("pageBinding", ["PageBindingOptions"]), typed("properties", ["Object"])],
    }),
    cls("PageTransition", "class", {
      properties: [
        typed("pageTransitionDirection", ["PageTransitionDirectionOptions", "NothingEnum"]),
      ],
    }),
    cls("FindTextPreference", "class", {
      properties: [typed("kinsokuSet", ["KinsokuSet", "NothingEnum"])],
    }),
    cls("PageSideOptions", "enum", { uses: 1 }),
    cls("PageBindingOptions", "enum", { uses: 1 }),
    cls("PageTransitionDirectionOptions", "enum", { uses: 1 }),
    cls("LinkStatus", "enum", { uses: 1 }),
    cls("BookContentStatus", "enum", { uses: 1 }),
    cls("CornerOptions", "enum", { uses: 236 }),
    cls("ArrowHead", "enum", { uses: 70 }),
    cls("KinsokuSet", "enum", { uses: 4 }),
    cls("NothingEnum", "enum", { uses: 400 }),
  ].map((c) => [c.name, c]),
);

const BINDING = "PageBindingOptions.LEFT_TO_RIGHT| PageTransitionDirectionOptions.LEFT_TO_RIGHT";
const prop = (name: string) => ({ kind: "prop" as const, name });
const path = (root: string | undefined, ...names: string[]): ResultPath => ({
  ...(root === undefined ? {} : { root }),
  steps: names.map((n) => (n === "[]" ? { kind: "index" as const } : prop(n))),
});

describe("candidatesOf", () => {
  it("splits an engine's union, trimmed, empty parts dropped", () => {
    expect(candidatesOf(BINDING)).toEqual([
      "PageBindingOptions.LEFT_TO_RIGHT",
      "PageTransitionDirectionOptions.LEFT_TO_RIGHT",
    ]);
    expect(candidatesOf("A.X")).toEqual(["A.X"]);
    expect(candidatesOf(" | ")).toEqual([]);
  });
});

describe("resolveEnum", () => {
  it("one candidate is shown as it is, whatever the hint", () => {
    expect(resolveEnum("PageSideOptions.LEFT_HAND", { prop: "status" }, CLASSES)).toEqual({
      pick: "PageSideOptions.LEFT_HAND",
      rest: [],
      how: "only",
    });
    expect(resolveEnum("[UnknownEnum].X", {}, CLASSES).pick).toBe("[UnknownEnum].X");
  });

  it("exact: the owning class's property names one candidate", () => {
    expect(
      resolveEnum(BINDING, { owners: ["DocumentPreference"], prop: "pageBinding" }, CLASSES),
    ).toEqual({ pick: "PageBindingOptions.LEFT_TO_RIGHT", rest: [], how: "exact" });
  });

  it("exact through a union with NothingEnum: only the candidates count", () => {
    expect(
      resolveEnum(
        BINDING,
        { owners: ["PageTransition"], prop: "pageTransitionDirection" },
        CLASSES,
      ),
    ).toEqual({ pick: "PageTransitionDirectionOptions.LEFT_TO_RIGHT", rest: [], how: "exact" });
  });

  it("exact with several owners when they agree", () => {
    const text = "LinkStatus.NORMAL| BookContentStatus.NORMAL";
    expect(resolveEnum(text, { owners: ["Window", "Link"], prop: "status" }, CLASSES).how).toBe(
      "exact",
    );
  });

  it("named: no owner, the property's name alone names one candidate", () => {
    expect(resolveEnum(BINDING, { prop: "pageBinding" }, CLASSES)).toEqual({
      pick: "PageBindingOptions.LEFT_TO_RIGHT",
      rest: [],
      how: "named",
    });
  });

  it("an owner without the property falls back to the name", () => {
    expect(resolveEnum(BINDING, { owners: ["Page"], prop: "pageBinding" }, CLASSES).how).toBe(
      "named",
    );
  });

  it("prior: a name shared by several enums is a guess, the rest kept", () => {
    expect(
      resolveEnum("LinkStatus.NORMAL| BookContentStatus.NORMAL", { prop: "status" }, CLASSES),
    ).toEqual({
      // A 1 : 1 tie goes by name.
      pick: "BookContentStatus.NORMAL",
      rest: ["LinkStatus.NORMAL"],
      how: "prior",
    });
  });

  it("prior: no hint ranks by how many properties use each enum", () => {
    expect(resolveEnum("ArrowHead.NONE| CornerOptions.NONE", {}, CLASSES)).toEqual({
      pick: "CornerOptions.NONE",
      rest: ["ArrowHead.NONE"],
      how: "prior",
    });
  });

  it("prior: an enum the typed source echoes ranks first, over usage, still a guess", () => {
    const source = "var a = arrowHeadOf(line); a";
    expect(resolveEnum("ArrowHead.NONE| CornerOptions.NONE", {}, CLASSES, source)).toEqual({
      pick: "ArrowHead.NONE",
      rest: ["CornerOptions.NONE"],
      how: "prior",
    });
  });

  it("prior: the longer echo wins; a tie falls back to usage", () => {
    const text = "PageSideOptions.X| PageBindingOptions.X| CornerOptions.X";
    // "pagebinding" (11) beats "pageside"'s "page" (4); CornerOptions echoes nothing.
    expect(resolveEnum(text, {}, CLASSES, "m = prefs.pageBinding; m").pick).toBe(
      "PageBindingOptions.X",
    );
    // "options" (7) in all three: usage decides, as with no source.
    expect(resolveEnum(text, {}, CLASSES, "myOptions").pick).toBe("CornerOptions.X");
  });

  it("prior: the echo ranks the candidates outside a narrowed pool too", () => {
    const r = resolveEnum(
      "KinsokuSet.NOTHING| NothingEnum.NOTHING| ArrowHead.NOTHING| CornerOptions.NOTHING",
      { prop: "kinsokuSet" },
      CLASSES,
      "x = arrowHead",
    );
    expect(r.rest.slice(-2)).toEqual(["ArrowHead.NOTHING", "CornerOptions.NOTHING"]);
  });

  it("prior within what the property allows: a narrowed pool comes first, the others last", () => {
    // kinsokuSet allows KinsokuSet and NothingEnum, both have NOTHING (CC3-F69's 12 cases).
    const text = "ArrowHead.NOTHING| KinsokuSet.NOTHING| NothingEnum.NOTHING";
    expect(
      resolveEnum(text, { owners: ["FindTextPreference"], prop: "kinsokuSet" }, CLASSES),
    ).toEqual({
      pick: "NothingEnum.NOTHING",
      rest: ["KinsokuSet.NOTHING", "ArrowHead.NOTHING"],
      how: "prior",
    });
  });

  it("a property unknown everywhere is a prior over every candidate", () => {
    expect(resolveEnum(BINDING, { prop: "s" }, CLASSES).how).toBe("prior");
  });

  it("an empty dictionary is a prior by name", () => {
    expect(
      resolveEnum(BINDING, { owners: ["DocumentPreference"], prop: "pageBinding" }, new Map()),
    ).toEqual({
      pick: "PageBindingOptions.LEFT_TO_RIGHT",
      rest: ["PageTransitionDirectionOptions.LEFT_TO_RIGHT"],
      how: "prior",
    });
  });
});

describe("echoOf", () => {
  it("is the longest run of the enum's name in the source, case-insensitive", () => {
    expect(echoOf("TextWrapModes", "var m = app.textWrapPreferences.textWrapMode; m")).toBe(12);
    expect(echoOf("TextWrapModes", "TEXTWRAPMODES.NONE")).toBe(13);
  });

  it("a run shorter than four letters counts for nothing (negative)", () => {
    expect(echoOf("Flip", "fli")).toBe(0);
    expect(echoOf("TextWrapModes", "app.selection")).toBe(0);
    expect(echoOf("TextWrapModes", "")).toBe(0);
  });

  it("asks again give the same answer from its memo", () => {
    expect(echoOf("PageSideOptions", "page.side")).toBe(4);
    expect(echoOf("PageSideOptions", "page.side")).toBe(4);
  });
});

describe("hintsOf", () => {
  it("walks from app through a union of window classes to the owner", () => {
    expect(hintsOf(path("app", "activeWindow", "activePage", "side"), CLASSES)).toEqual({
      value: { owners: ["Page"], prop: "side" },
    });
  });

  it("an index on a collection reaches its elements; a method its return type", () => {
    expect(hintsOf(path("app", "activeDocument", "links", "[]", "status"), CLASSES).value).toEqual({
      owners: ["Link"],
      prop: "status",
    });
    const viaItem: ResultPath = {
      root: "app",
      steps: [prop("activeDocument"), prop("pages"), { kind: "call", name: "item" }, prop("side")],
    };
    expect(hintsOf(viaItem, CLASSES).value).toEqual({ owners: ["Page"], prop: "side" });
  });

  it("a root other than app, or a lost step, keeps the property's name only", () => {
    expect(hintsOf(path("doc", "documentPreferences", "pageBinding"), CLASSES).value).toEqual({
      prop: "pageBinding",
    });
    expect(hintsOf(path("app", "nope", "pageBinding"), CLASSES).value).toEqual({
      prop: "pageBinding",
    });
    expect(hintsOf(path(undefined, "pageBinding"), CLASSES).value).toEqual({ prop: "pageBinding" });
  });

  it("a path ending in .properties gives its owner for the object's keys", () => {
    expect(
      hintsOf(path("app", "activeDocument", "documentPreferences", "properties"), CLASSES),
    ).toEqual({
      value: {},
      fields: ["DocumentPreference"],
    });
    expect(hintsOf(path("x", "properties"), CLASSES)).toEqual({ value: {}, fields: [] });
  });

  it("Enum.VALUE names its enum, from the root or a step; resolved exact", () => {
    expect(hintsOf(path("PageBindingOptions", "LEFT_TO_RIGHT"), CLASSES)).toEqual({
      value: { enum: "PageBindingOptions" },
    });
    const uxp = path("id", "PageTransitionDirectionOptions", "LEFT_TO_RIGHT");
    const hint = hintsOf(uxp, CLASSES).value;
    expect(hint).toEqual({ enum: "PageTransitionDirectionOptions" });
    expect(resolveEnum(BINDING, hint, CLASSES)).toEqual({
      pick: "PageTransitionDirectionOptions.LEFT_TO_RIGHT",
      rest: [],
      how: "exact",
    });
  });

  it("a root or step that is no enum, or an enum the value lacks, gives no enum (negative)", () => {
    expect(hintsOf(path("Page", "side"), CLASSES).value).toEqual({ prop: "side" });
    expect(hintsOf(path("NoSuchEnum", "LEFT_TO_RIGHT"), CLASSES).value).toEqual({
      prop: "LEFT_TO_RIGHT",
    });
    expect(resolveEnum(BINDING, { enum: "PageSideOptions" }, CLASSES).how).toBe("prior");
  });

  it("no hint: no path, or one ending in a call or an index", () => {
    expect(hintsOf(undefined, CLASSES)).toEqual({ value: {} });
    expect(hintsOf({ root: "app", steps: [] }, CLASSES)).toEqual({ value: {} });
    expect(hintsOf(path("app", "activeDocument", "pages", "[]"), CLASSES)).toEqual({ value: {} });
  });
});

describe("hasGuess", () => {
  const E = (response: string): Envelope => ({ dataType: "ENUM", response });
  const binding = path("app", "activeDocument", "documentPreferences", "pageBinding");

  it("an enum read from its property is no guess; the same value with no place is one", () => {
    expect(hasGuess(E(BINDING), rootScope(binding, CLASSES), CLASSES)).toBe(false);
    expect(hasGuess(E(BINDING), NO_HINT, CLASSES)).toBe(true);
  });

  it("finds a guess inside arrays and objects, by the value tree's rules", () => {
    const arr: Envelope = {
      dataType: "ARRAY",
      response: [{ dataType: "NUMBER", response: 1 }, E(BINDING)],
    };
    expect(hasGuess(arr, NO_HINT, CLASSES)).toBe(true);
    // An object's key names its value: no guess.
    const keyed: Envelope = { dataType: "OBJECT", response: { pageBinding: E(BINDING) } };
    expect(hasGuess(keyed, NO_HINT, CLASSES)).toBe(false);
    const unkeyed: Envelope = { dataType: "OBJECT", response: { x: E(BINDING) } };
    expect(hasGuess(unkeyed, NO_HINT, CLASSES)).toBe(true);
    const map: Envelope = {
      dataType: "MAP",
      response: [[{ dataType: "STRING", response: "k" }, E(BINDING)]],
    };
    expect(hasGuess(map, NO_HINT, CLASSES)).toBe(true);
  });

  it("a value one enum owns, or no enum at all, is no guess (negative)", () => {
    expect(hasGuess(E("PageSideOptions.LEFT_HAND"), NO_HINT, CLASSES)).toBe(false);
    expect(hasGuess({ dataType: "STRING", response: BINDING }, NO_HINT, CLASSES)).toBe(false);
    expect(hasGuess(undefined, NO_HINT, CLASSES)).toBe(false);
  });

  it("malformed values are no guess and never throw (negative)", () => {
    for (const junk of [
      null,
      7,
      "x",
      { dataType: "ENUM", response: 5 },
      { dataType: "ARRAY", response: "no" },
      { dataType: "OBJECT", response: null },
      { dataType: "REFLECTION" },
    ])
      expect(hasGuess(junk, NO_HINT, CLASSES)).toBe(false);
  });
});
