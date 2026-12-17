import { describe, expect, it, vi } from "vite-plus/test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Argument, Dictionary, Member } from "../../../../types/dictionary";
import { DEFAULT_INSPECTOR_SETTINGS } from "../../../../types/guards";
import fixture from "../../dev/inspector-fixture.json";
import { correctDictionary, FIXES, LOCATION, parseKey } from "./corrections";
import { InspectorView, START_CLASS } from "./InspectorView";
import { useHistory } from "./model";
import { LOCATION_TITLE, typeText } from "./types";

/**
 * The hard-coded corrections on InDesign 2025's dictionary (the fixture: five classes
 * in full, the rest without members).
 */

const raw = fixture as unknown as Dictionary;
const fixed = correctDictionary(raw);
const classOf = (d: Dictionary, n: string) => d.classes.find((c) => c.name === n)!;
const member = (d: Dictionary, c: string, m: string): Member =>
  [...classOf(d, c).properties, ...classOf(d, c).methods].find((x) => x.name === m)!;
const arg = (d: Dictionary, c: string, m: string, a: string): Argument =>
  member(d, c, m).arguments!.find((x) => x.name === a)!;
const full = new Set(
  raw.classes.filter((c) => c.properties.length + c.methods.length).map((c) => c.name),
);

describe("the list", () => {
  const keys = FIXES.flatMap((f) => f.keys.map((key) => ({ key, f })));

  it("every key parses, and every fix cites a brain entry", () => {
    for (const { key, f } of keys) expect(parseKey(key), key).not.toBeNull();
    for (const f of FIXES) expect(f.source).toMatch(/^CC3-[A-Z]\d+$/);
    expect(parseKey("transform(from)")).toBeNull();
    expect(parseKey("*.transform(from")).toBeNull();
  });

  it("every class a key names is in InDesign's dictionary", () => {
    const names = new Set(raw.classes.map((c) => c.name));
    for (const { key } of keys) {
      const k = parseKey(key)!;
      if (k.cls !== "*") expect(names.has(k.cls), key).toBe(true);
    }
  });

  it("every key on a class the fixture has in full names a member, and an argument, that exist", () => {
    let checked = 0;
    for (const { key } of keys) {
      const k = parseKey(key)!;
      const on = k.cls === "*" ? ["PageItem", "TextFrame", "Application"] : [k.cls];
      const hit = on.filter((c) => full.has(c));
      if (!hit.length) continue;
      if (k.cls === "*" && k.member === "add") continue; // EventListeners is not in the fixture
      const found = hit.some((c) => {
        const m = [...classOf(raw, c).properties, ...classOf(raw, c).methods].find(
          (x) => x.name === k.member,
        );
        return m && (k.arg === undefined || m.arguments?.some((a) => a.name === k.arg));
      });
      expect(found, key).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(10);
  });
});

describe("the fixes", () => {
  it("a location argument is one Location, its forms in its help, InDesign's text kept", () => {
    for (const [m, a] of [
      ["transform", "from"],
      ["resolve", "location"],
      ["resize", "from"],
    ]) {
      const before = arg(raw, "PageItem", m, a);
      const after = arg(fixed, "PageItem", m, a);
      expect(before.type.union.length, `${m}(${a})`).toBe(6);
      expect(after.type.union).toEqual([{ name: LOCATION, isArray: false, kind: "primitive" }]);
      expect(after.supplements?.map((s) => s.label)).toEqual(["Forms", "Where"]);
      expect(after.corrected?.help.help).toBe(before.help);
      expect(after.corrected?.type).toEqual(before.type);
    }
    expect(arg(fixed, "PageItem", "transform", "from").help).toMatch(
      /origin of the transformation/,
    );
  });

  it("a bounding box `in` takes the ordered array as a type, nothing left unresolved", () => {
    const resize = arg(fixed, "PageItem", "resize", "in");
    expect(typeText(resize.type)).toBe(
      "CoordinateSpaces | BoundingBoxLimits | [CoordinateSpaces, BoundingBoxLimits]",
    );
    expect(resize.type.unresolved).toBeUndefined();
    expect(resize.type.inferred).toBe("full");
    expect(resize.supplements?.[0].text).not.toMatch(/Ordered array/);
    expect(typeText(arg(fixed, "PageItem", "reframe", "in").type)).toBe(
      "CoordinateSpaces | [CoordinateSpaces, BoundingBoxLimits]",
    );
    expect(arg(raw, "PageItem", "reframe", "in").type.inferred).toBe("partial");
  });

  it("captures is marked obsolete, its help and type as InDesign gave them", () => {
    for (const m of ["addEventListener", "removeEventListener"]) {
      const a = arg(fixed, "PageItem", m, "captures");
      expect(a.corrected?.obsolete).toBe(true);
      expect(a.help).toBe(arg(raw, "PageItem", m, "captures").help);
      expect(a.type).toEqual(arg(raw, "PageItem", m, "captures").type);
    }
    expect(arg(fixed, "PageItem", "addEventListener", "handler").corrected).toBeUndefined();
  });

  it("a silent null joins the read types; a subclass inherits a Class+ key", () => {
    for (const [c, m] of [
      ["PageItem", "parentPage"],
      ["TextFrame", "parentPage"],
      ["TextFrame", "nextTextFrame"],
      ["TextFrame", "overriddenMasterPageItem"],
    ]) {
      const t = member(fixed, c, m).type;
      expect(t.union.at(-1), `${c}.${m}`).toEqual({
        name: "null",
        isArray: false,
        kind: "primitive",
      });
      expect(member(raw, c, m).type.union.some((r) => r.name === "null")).toBe(false);
    }
    // nextTextFrame's write side stays without null.
    expect(typeText(member(fixed, "TextFrame", "nextTextFrame").type)).toBe(
      "returns TextFrame | TextPath | null · accepts TextFrame | TextPath | NothingEnum",
    );
  });

  it("what no key names is the same object; a key on another class does not reach it", () => {
    expect(classOf(fixed, "Justification")).toBe(classOf(raw, "Justification"));
    expect(member(fixed, "PageItem", "geometricBounds")).toBe(
      member(raw, "PageItem", "geometricBounds"),
    );
    // TextFrame.nextTextFrame is keyed on TextFrame alone: Application has no such member, and
    // `Story.itemLink` never touches the PageItem family's own itemLink-less members.
    expect(member(fixed, "Application", "activeDocument").corrected).toBeUndefined();
    expect(raw.classes.every((c) => c.properties.every((m) => !m.corrected))).toBe(true);
  });

  it("two fixes on one item keep InDesign's original and both reasons", () => {
    const d = correctDictionary(raw, [
      {
        keys: ["PageItem.parentPage"],
        source: "CC3-F75",
        why: "one",
        fix: (m) => ({ help: "first" }),
      },
      {
        keys: ["PageItem+.parentPage"],
        source: "CC3-F75",
        why: "two",
        fix: (m) => ({ help: `${m.help} second` }),
      },
    ]);
    const m = member(d, "PageItem", "parentPage");
    expect(m.help).toBe("first second");
    expect(m.corrected?.help.help).toBe(member(raw, "PageItem", "parentPage").help);
    expect(m.corrected?.why).toBe("one; two");
  });

  it("a fix that throws leaves the dictionary as InDesign gave it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = correctDictionary(raw, [
      {
        keys: ["PageItem.parentPage"],
        source: "CC3-F75",
        why: "boom",
        fix: () => {
          throw new Error("boom");
        },
      },
    ]);
    expect(d).toBe(raw);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("a malformed key, or one naming no class, changes nothing", () => {
    const d = correctDictionary(raw, [
      {
        keys: ["parentPage", "Nowhere.parentPage"],
        source: "CC3-F75",
        why: "x",
        fix: () => ({ help: "x" }),
      },
    ]);
    expect(d.classes.every((c, i) => c === raw.classes[i])).toBe(true);
  });
});

function Own(props: Omit<Parameters<typeof InspectorView>[0], "nav">) {
  return <InspectorView {...props} nav={useHistory({ cls: START_CLASS })} />;
}

describe("in the Inspector", () => {
  function show(query: string) {
    render(
      <Own
        dictionary={fixed}
        settings={DEFAULT_INSPECTOR_SETTINGS}
        status={null}
        readError={null}
        onRetry={() => {}}
        onRegenerate={() => {}}
        onPreferences={() => {}}
      />,
    );
    const field = screen.getByLabelText("Go to a class or member");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: query } });
    fireEvent.keyDown(field, { key: "Enter" });
  }

  it("a corrected argument shows CC3, its hover InDesign's own text and type", () => {
    show("PageItem.transform");
    const marks = document.querySelectorAll("[data-correction]");
    expect(marks.length).toBe(1);
    const title = marks[0].getAttribute("title")!;
    expect(title).toMatch(/^Corrected by Command Console: /);
    expect(title).toContain("The temporary origin during the transformation.");
    expect(title).toContain("Type: Real[2] | AnchorPoint | Real[2][] | +3");
    expect(
      screen.getAllByText(LOCATION).some((e) => e.getAttribute("title") === LOCATION_TITLE),
    ).toBe(true);
  });

  it("an obsolete argument is struck through, its hover says so", () => {
    show("PageItem.addEventListener");
    const names = screen.getAllByText("captures");
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) {
      expect(n.className).toMatch(/line-through/);
      expect(n.getAttribute("title")).toBe("Obsolete: InDesign ignores it");
    }
    expect(screen.getAllByText("handler").every((n) => !/line-through/.test(n.className))).toBe(
      true,
    );
  });

  it("an uncorrected member shows no mark", () => {
    show("PageItem.geometricBounds");
    expect(document.querySelector("[data-correction]")).toBeNull();
  });

  it("a corrected property's mark sits by its help", () => {
    show("PageItem.parentPage");
    const mark = document.querySelector("[data-correction]")!;
    expect(mark.getAttribute("title")).toContain("reads null when empty");
    expect(mark.getAttribute("title")).toContain("Type: Page");
  });
});
