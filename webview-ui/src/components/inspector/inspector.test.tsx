import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, useState } from "react";
import type { Dictionary, TypeInfo, TypeRef } from "../../../../types/dictionary";
import { CARD_DELAY_MS } from "../console/InspectorLink";
import { typeText } from "./types";
import { DEFAULT_INSPECTOR_SETTINGS } from "../../../../types/guards";
import type { DictionaryStatusMessage, InspectorSettings } from "../../../../types/messages";
import fixture from "../../dev/inspector-fixture.json";
import { InspectorProvider } from "./chrome";
import { InspectorView, START_CLASS } from "./InspectorView";
import {
  buildModel,
  fourCharCode,
  HISTORY_MAX,
  ordered,
  recentClasses,
  score,
  search,
  sectionsOf,
  useHistory,
  type Nav,
} from "./model";
import { MemberRow } from "./members";

vi.mock(import("./members"), async (original) => {
  const real = await original();
  return { ...real, MemberRow: vi.fn(real.MemberRow) };
});
import { helpParts, specialUnion, TypeLabel, UNIT_TITLE, writeTypes } from "./types";

/** InDesign 2025's dictionary: five classes in full, the rest without their members. */

const dictionary = fixture as unknown as Dictionary;
const model = buildModel(dictionary);
const cls = (n: string) => model.byName.get(n)!;
/** How many classes TextFrame.parent names. It depends on the fixture's InDesign version. */
const PARENTS = cls("TextFrame").properties.find((m) => m.name === "parent")!.type.union.length;
const DEFAULTS = DEFAULT_INSPECTOR_SETTINGS;
const READY: DictionaryStatusMessage = {
  state: "ready",
  url: null,
  appVersion: dictionary.app.version,
  domName: "21.4",
  domTime: "9-7-2026 19:29:54",
  classListHash: dictionary.classListHash,
  classes: dictionary.classes.length,
  stale: false,
};

function jumpTo(query: string) {
  const field = screen.getByLabelText("Go to a class or member");
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: query } });
  fireEvent.keyDown(field, { key: "Enter" });
}

function WithNav(props: Omit<Parameters<typeof InspectorView>[0], "nav"> & { nav?: Nav }) {
  const own = useHistory({ cls: START_CLASS });
  return <InspectorView {...props} nav={props.nav ?? own} />;
}

function view(props: Partial<Parameters<typeof InspectorView>[0]> = {}) {
  return (
    <WithNav
      dictionary={dictionary}
      settings={DEFAULTS}
      status={READY}
      readError={null}
      onRetry={() => {}}
      onRegenerate={() => {}}
      onPreferences={() => {}}
      {...props}
    />
  );
}

function Host({ prefs = DEFAULTS }: { prefs?: InspectorSettings }) {
  return view({ settings: prefs });
}
function renderHost(prefs?: InspectorSettings) {
  const r = render(<Host prefs={prefs} />);
  jumpTo("TextFrame");
  return r;
}

describe("search", () => {
  it("ranks an exact name, then a prefix, then camel humps, then a substring", () => {
    expect(score("TextFrame", "textframe")).toBeGreaterThan(score("TextFrames", "textframe"));
    expect(score("TextFrame", "tf")).toBeGreaterThan(0);
    expect(score("TextFrame", "frame")).toBeGreaterThan(score("TextFrame", "tfe"));
    expect(score("TextFrame", "xyz")).toBe(0);
  });

  it("finds a class by its humps, and Class.member", () => {
    expect(search(model, "tf", false)[0].loc).toEqual({ cls: "TextFrame" });
    const hits = search(model, "tf.move", false);
    expect(hits[0].loc).toEqual({ cls: "TextFrame", member: "move" });
  });

  it("finds a member alone, below the classes", () => {
    const hits = search(model, "contents", false);
    expect(hits.some((h) => h.loc.cls === "TextFrame" && h.loc.member === "contents")).toBe(true);
  });

  it("answers type: and help: only when advanced search is on", () => {
    const typed = search(model, "type:Swatch", true);
    expect(typed.length).toBeGreaterThan(0);
    expect(typed.every((h) => h.member!.type.union.some((r) => r.name === "Swatch"))).toBe(true);
    expect(search(model, "type:Swatch", false).some((h) => h.member?.type.union.length)).toBe(
      false,
    );
    const help = search(model, "help:baseline", true);
    expect(help.length).toBeGreaterThan(0);
    expect(help[0].excerpt?.toLowerCase()).toContain("baseline");
  });

  it("finds nothing for an empty query", () => {
    expect(search(model, "  ", true)).toEqual([]);
  });
});

describe("members", () => {
  it("sorts A–Z or keeps the declared order; an enum's values always as declared", () => {
    const props = cls("TextFrame").properties;
    const az = ordered(props, "az", "properties").map((m) => m.name);
    expect(az).toEqual([...az].sort((a, b) => a.localeCompare(b, "en", { numeric: true })));
    expect(ordered(props, "declared", "properties")).toBe(props);
    const values = sectionsOf(cls("Justification"))[0];
    expect(values.id).toBe("values");
    expect(ordered(values.members, "az", "values")[0].name).toBe("LEFT_ALIGN");
  });

  it("derives an enum value's four-character code, and only from four printable bytes", () => {
    expect(fourCharCode("1818584692")).toBe("left");
    expect(fourCharCode("1")).toBeNull();
    expect(fourCharCode("abc")).toBeNull();
    expect(fourCharCode(undefined)).toBeNull();
    expect(fourCharCode(String(0x7f414141))).toBeNull();
  });
});

describe("history", () => {
  it("goes back and forward, and a new link clears the forward stack", () => {
    const { result } = renderHook(() => useHistory({ cls: "TextFrame" }));
    act(() => result.current.go({ cls: "PageItem" }));
    act(() => result.current.go({ cls: "Application" }));
    act(() => result.current.back());
    expect(result.current.loc.cls).toBe("PageItem");
    expect(result.current.canForward).toBe(true);
    act(() => result.current.go({ cls: "Justification" }));
    expect(result.current.canForward).toBe(false);
    expect(result.current.recent.slice(0, 3)).toEqual(["Justification", "PageItem", "TextFrame"]);
  });

  it("does not stack the place it is already at", () => {
    const { result } = renderHook(() => useHistory({ cls: "TextFrame" }));
    act(() => result.current.go({ cls: "TextFrame" }));
    expect(result.current.canBack).toBe(false);
  });
});

describe("an enum's hover card in the Inspector", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const justified = {
    ...dictionary,
    classes: dictionary.classes.map((c) =>
      c.name === "TextFrame"
        ? {
            ...c,
            properties: [
              ...c.properties,
              {
                name: "justification",
                access: "readwrite",
                help: "The paragraph alignment.",
                type: {
                  declared: "Justification",
                  isArray: false,
                  union: [{ name: "Justification", isArray: false, kind: "class" }],
                  inferred: "declared",
                },
              },
            ],
          }
        : c,
    ),
  } as Dictionary;
  const values = cls("Justification").staticProperties.map((v) => v.name);
  const show = () => {
    render(view({ dictionary: justified }));
    jumpTo("TextFrame");
    return screen.getAllByRole("link", { name: "Justification" })[0];
  };
  const card = () => document.querySelector<HTMLElement>('[data-part="hover-card"]');
  const dwell = (el: Element) => {
    vi.useFakeTimers();
    fireEvent.mouseEnter(el);
    act(() => vi.advanceTimersByTime(CARD_DELAY_MS));
  };

  it("lists an enum type's values, each copyable, without leaving the page", () => {
    const link = show();
    expect(link.tabIndex).toBe(0);
    dwell(link);
    const shown = card();
    expect(shown).not.toBeNull();
    expect(values.length).toBeGreaterThan(1);
    for (const v of values) expect(within(shown!).getByText(v)).toBeTruthy();
    expect(within(shown!).getByTitle(`Copy Justification.${values[0]}`)).toBeTruthy();
    expect(screen.getAllByText("A text frame.").length).toBeGreaterThan(0);
  });

  it("opens the enum's page on a click, as before", () => {
    fireEvent.click(show());
    expect(screen.queryAllByText("A text frame.")).toHaveLength(0);
    expect(screen.getAllByText(values[0]).length).toBeGreaterThan(0);
  });

  it("shows no card for a class that is not an enum", () => {
    show();
    dwell(screen.getAllByRole("link", { name: "PageItem" })[0]);
    expect(card()).toBeNull();
  });
});

describe("the Inspector", () => {
  it("shows TextFrame, its members and its superclass link", () => {
    renderHost();
    expect(screen.getAllByText("absoluteFlip").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "PageItem" }).length).toBeGreaterThan(0);
  });

  it("goes to a class from a link, and back", () => {
    renderHost();
    fireEvent.click(screen.getAllByRole("link", { name: "PageItem" })[0]);
    expect(screen.getAllByText(/^PageItem$/).length).toBeGreaterThan(0);
    expect(screen.queryAllByText("A text frame.")).toHaveLength(0);
    fireEvent.click(screen.getByTitle("Back (Alt+←)"));
    expect(screen.getAllByText("A text frame.").length).toBeGreaterThan(0);
  });

  it("jumps from the jump field with Enter", () => {
    renderHost();
    const field = screen.getByLabelText("Go to a class or member");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "Justification" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getAllByText("CENTER_ALIGN").length).toBeGreaterThan(0);
  });

  it("filters the members by name; the filter resets with the class", () => {
    renderHost();
    const filter = screen.getByLabelText("Filter TextFrame's members");
    fireEvent.change(filter, { target: { value: "absoluteFlip" } });
    expect(screen.queryAllByText("allowOverrides")).toHaveLength(0);
    expect(screen.getAllByText("absoluteFlip").length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("link", { name: "PageItem" })[0]);
    expect((screen.getByLabelText("Filter PageItem's members") as HTMLInputElement).value).toBe("");
  });
});

describe("round 1: nothing cut, fields select, the accordion's shortcuts", () => {
  it("cuts no text with an ellipsis", () => {
    const { container } = renderHost();
    expect(container.querySelectorAll(".truncate, .line-clamp-2")).toHaveLength(0);
    const field = screen.getByLabelText("Go to a class or member");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "tf" } });
    expect(container.querySelectorAll(".truncate")).toHaveLength(0);
  });

  it("the jump field keeps the class it shows when focused, and lists only once typed", () => {
    renderHost();
    const field = screen.getByLabelText("Go to a class or member") as HTMLInputElement;
    fireEvent.focus(field);
    expect(field.value).toBe("TextFrame");
    expect(screen.queryByRole("listbox", { name: "Matches" })).toBeNull();
    fireEvent.change(field, { target: { value: "TextFramePref" } });
    const list = screen.getByRole("listbox", { name: "Matches" });
    expect(list.textContent).toContain("TextFramePreference");
  });

  it("a focused field selects its text", async () => {
    renderHost();
    const filter = screen.getByLabelText("Filter TextFrame's members") as HTMLInputElement;
    fireEvent.change(filter, { target: { value: "absolute" } });
    filter.blur();
    fireEvent.focus(filter);
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect([filter.selectionStart, filter.selectionEnd]).toEqual([0, "absolute".length]);
  });

  it("a section header folds its section, and its shortcut opens it again", () => {
    renderHost();
    const header = screen
      .getAllByRole("button", { expanded: true })
      .find((b) => b.textContent?.startsWith("Methods"))!;
    expect(screen.getAllByText("move").length).toBeGreaterThan(0);
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryAllByText("move")).toHaveLength(0);
    const shortcut = screen
      .getAllByRole("button")
      .find((b) => !b.hasAttribute("aria-expanded") && b.textContent?.startsWith("Methods"))!;
    fireEvent.click(shortcut);
    expect(screen.getAllByText("move").length).toBeGreaterThan(0);
  });
});

describe("every type is shown", () => {
  const member = (c: string, m: string) =>
    [...cls(c).properties, ...cls(c).methods].find((x) => x.name === m)!;
  function Label({ type }: { type: Parameters<typeof TypeLabel>[0]["type"] }) {
    const nav = useHistory({ cls: "TextFrame" });
    const ctx = useMemo(() => ({ model, prefs: DEFAULTS, nav }), [nav]);
    return (
      <InspectorProvider value={ctx}>
        <TypeLabel type={type} />
      </InspectorProvider>
    );
  }

  it("a method that returns nothing shows undefined", () => {
    const move = member("TextFrame", "move");
    expect(move.type.declared).toBe("undefined");
    const { container } = render(<Label type={move.type} />);
    expect(container.textContent).toBe("undefined");
  });

  it("an any the help only partly resolves shows any, an array as any[]", () => {
    const arg = member("Application", "exportArticleFolio").arguments!.find(
      (a) => a.name === "folioMetadata",
    )!;
    expect([arg.type.union.length, arg.type.inferred]).toEqual([0, "partial"]);
    const { container } = render(<Label type={arg.type} />);
    expect(container.textContent).toBe("any[] …");
    expect(container.querySelector("[title]")?.getAttribute("title")).toContain("Ordered array");
  });

  it("a method row and its detail both show the undefined return", () => {
    renderHost();
    const row = screen.getAllByRole("button").find((b) => b.textContent?.includes(" move("))!;
    expect(row.textContent?.startsWith("undefined move(")).toBe(true);
    fireEvent.click(row);
    expect(screen.getByText("Returns")).toBeInTheDocument();
  });
});

describe("a property's read and write sides", () => {
  const swatch: TypeRef = { name: "Swatch", isArray: false, kind: "class" };
  const nothing: TypeRef = { name: "NothingEnum", isArray: false, kind: "class" };
  const nul: TypeRef = { name: "null", isArray: false, kind: "primitive" };
  const str: TypeRef = { name: "String", isArray: false, kind: "primitive" };
  const fill: TypeInfo = {
    declared: "varies=any",
    isArray: false,
    union: [swatch, nothing, nul],
    accepts: [str],
    inferred: "full",
  };
  function Label({ type, brief }: { type: TypeInfo; brief?: boolean }) {
    const nav = useHistory({ cls: "TextFrame" });
    const ctx = useMemo(() => ({ model, prefs: DEFAULTS, nav }), [nav]);
    return (
      <InspectorProvider value={ctx}>
        <TypeLabel type={type} brief={brief} />
      </InspectorProvider>
    );
  }

  it("labels both sides, returns then accepts: null is read only, the extras write only", () => {
    expect(writeTypes(fill)?.map((r) => r.name)).toEqual(["Swatch", "NothingEnum", "String"]);
    const { container } = render(<Label type={fill} brief />);
    expect(container.textContent).toBe(
      "returns ≈Swatch | NothingEnum | null · accepts Swatch | NothingEnum | String",
    );
    expect(container.querySelector("[data-write-types]")).not.toBeNull();
  });

  it("one side, one type, no labels when nothing is write only (negative)", () => {
    const one: TypeInfo = { ...fill, accepts: undefined };
    expect(writeTypes(one)).toBeNull();
    const { container } = render(<Label type={one} />);
    expect(container.textContent).toBe("≈Swatch | NothingEnum | null");
    expect(container.querySelector("[data-write-types]")).toBeNull();
  });

  it("the hover card's one line says the same", () => {
    expect(typeText(fill)).toBe(
      "returns Swatch | NothingEnum | null · accepts Swatch | NothingEnum | String",
    );
    expect(typeText({ ...fill, accepts: [] })).toBe("Swatch | NothingEnum | null");
  });

  it("a row labels both sides; its detail gives Returns and Accepts their own lines", () => {
    // TextFrame.fillColor is declared Swatch, and its help adds "Can also accept: String".
    renderHost();
    const row = screen
      .getAllByRole("button", { expanded: false })
      .find((b) => b.textContent?.startsWith("fillColor"))!;
    expect(row.textContent).toContain("returns ≈Swatch · accepts Swatch | String");
    fireEvent.click(row);
    const box = row.parentElement!;
    const line = (name: string) =>
      within(box).getByText(name, { selector: "span" }).nextElementSibling!;
    expect(line("Returns").textContent).toBe("≈Swatch");
    expect(line("Accepts").textContent).toBe("≈Swatch | String");
    expect(within(box).queryByText("Type", { selector: "span" })).toBeNull();
  });

  it("type: finds a member by a type only its write side takes", () => {
    const d = structuredClone(dictionary);
    const tf = d.classes.find((c) => c.name === "TextFrame")!;
    tf.properties[0].type = { ...fill, accepts: [{ ...str, name: "Zzwrite" }] };
    const m = buildModel(d);
    expect(search(m, "type:zzwrite", true).map((h) => h.loc)).toEqual([
      { cls: "TextFrame", member: tf.properties[0].name },
    ]);
    expect(search(model, "type:zzwrite", true)).toEqual([]);
  });
});

describe("round 2: kind tags, the full signature, the recent strip", () => {
  const row = (start: string) =>
    screen
      .getAllByRole("button", { expanded: false })
      .find((b) => b.textContent?.startsWith(start));

  it("shows a method as CC II did: return type, name, (arg:Type, [optional:Type])", () => {
    renderHost();
    const move = row("undefined move(")!;
    expect(move.textContent).toMatch(/^undefined move\(\[to:.*Spread.*\], \[by:Unit\[\]\]\)$/);
    const add = row("EventListener addEventListener(")!;
    expect(add.textContent).toContain("(eventType:String, handler:");
    expect(add.textContent).toContain(", [captures:Boolean])");
  });

  it("a Unit, declared or named in the help, says in its tooltip what it is", () => {
    renderHost();
    const move = row("undefined move(")!;
    // `to` has its Unit from the help ("Array of 2 Units"); `by` is declared a Measurement Unit.
    const units = [...move.querySelectorAll<HTMLElement>("span")].filter(
      (e) => e.firstChild?.nodeType === Node.TEXT_NODE && e.firstChild.textContent === "Unit",
    );
    expect(units.length).toBeGreaterThanOrEqual(2);
    for (const u of units) expect(u.title).toBe(UNIT_TITLE);
    const others = [...move.querySelectorAll<HTMLElement>("[title]")].filter(
      (e) => !/^Unit/.test(e.textContent ?? ""),
    );
    for (const o of others) expect(o.title).not.toBe(UNIT_TITLE);
  });

  it("without the full signature, a method is name(args?) with its return type on the right", () => {
    renderHost({ ...DEFAULTS, fullSignature: false });
    expect(row("undefined move(")).toBeUndefined();
    const move = row("move(")!;
    expect(move.textContent).toBe("move(to?, by?)undefined");
  });

  it("lists a method match as Class.name(args?), even with the full signature on", () => {
    renderHost();
    const field = screen.getByLabelText("Go to a class or member");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "TextFrame.move" } });
    const list = screen.getByRole("listbox", { name: "Matches" });
    expect(list.textContent).toContain("TextFrame.move(to?, by?)");
    expect(list.textContent).not.toContain("TextFrame.undefined");
    expect(within(list).queryAllByRole("link")).toHaveLength(0);
  });

  it("tags a kind with one letter: N native object, C collection, E enumeration", () => {
    renderHost();
    const tags = [...document.querySelectorAll('[title="Native object"]')];
    expect(tags.length).toBeGreaterThan(0);
    expect(tags.every((t) => t.textContent === "N")).toBe(true);
    expect(screen.queryByTitle("class")).toBeNull();
    fireEvent.click(screen.getAllByRole("link", { name: "TextFrames" })[0]);
    expect(screen.getAllByTitle("Collection")[0].textContent).toBe("C");
  });

  it("no longer marks a class dynamic", () => {
    renderHost();
    expect(screen.queryByText("dynamic")).toBeNull();
  });

  it("keeps the recent classes on one line between scroll buttons", () => {
    renderHost();
    fireEvent.click(screen.getAllByRole("link", { name: "PageItem" })[0]);
    const left = screen.getByTitle("Scroll left");
    const strip = left.nextElementSibling as HTMLElement;
    expect(strip.className).toContain("overflow-x-auto");
    expect(strip.className).not.toContain("flex-wrap");
    expect(strip.textContent).toContain("TextFrame");
    expect(screen.getByTitle("Scroll right")).toBeInTheDocument();
  });
});

describe("round 3: long unions collapse, the class list is a drawer", () => {
  const rowOf = (start: string) =>
    screen
      .getAllByRole("button", { expanded: false })
      .find((b) => b.textContent?.startsWith(start))!;

  it("a row shows a union of 5–10 types as its first three and +N, which opens the rest", () => {
    renderHost();
    const row = rowOf("overriddenMasterPageItem");
    const union = cls("TextFrame").properties.find((m) => m.name === "overriddenMasterPageItem")!
      .type.union;
    expect(union.length).toBe(5);
    const more = within(row).getByRole("button", { name: "+2" });
    expect(row.textContent).not.toContain(union[4].name);
    fireEvent.click(more);
    expect(row.textContent).toContain(union[4].name);
    expect(row.getAttribute("aria-expanded")).toBe("false");
  });

  it("a union of four or fewer stays whole, and the detail shows every type", () => {
    renderHost();
    const row = rowOf("overriddenMasterPageItem");
    fireEvent.click(row);
    const union = cls("TextFrame").properties.find((m) => m.name === "overriddenMasterPageItem")!
      .type.union;
    const detail = row.parentElement!.textContent!;
    expect(union.every((r) => detail.includes(r.name))).toBe(true);
  });

  it("the class list is a drawer at any width, and a pick closes it", () => {
    renderHost();
    fireEvent.click(screen.getByTitle("Class list"));
    expect(screen.getByLabelText("Filter classes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "A–Z" }));
    fireEvent.click(
      screen.getAllByRole("option").find((o) => o.textContent?.endsWith("PageItem"))!,
    );
    expect(screen.queryByLabelText("Filter classes")).toBeNull();
  });
});

describe("round 4: more than ten types are summarised, in types and help", () => {
  const parentOf = (c: string) => cls(c).properties.find((m) => m.name === "parent")!;
  const rowOf = (start: string) =>
    screen
      .getAllByRole("button", { expanded: false })
      .find((b) => b.textContent?.startsWith(start))!;

  it("finds a run of more than ten class names in help, and leaves shorter lists alone", () => {
    const isClass = (n: string) => model.byName.has(n);
    const parts = helpParts(parentOf("TextFrame").help, isClass);
    const run = parts.find((p) => p.kind === "run")!;
    expect(run.kind === "run" && run.names.length).toBe(PARENTS);
    // The article is folded with the run: "(a 17 types)" would read wrong.
    expect(parts[0]).toEqual({ kind: "text", text: "The parent of the TextFrame (" });
    expect(run.kind === "run" && run.lead).toBe("a ");
    expect(parts.at(-1)).toEqual({ kind: "text", text: ")." });
    const ten = Array.from({ length: 10 }, (_, i) => model.sorted[i * 50].name).join(", ");
    expect(helpParts(`Can return: ${ten}.`, isClass).every((p) => p.kind === "text")).toBe(true);
  });

  it("a row shows a huge union as its count, in the type and in the help line", () => {
    renderHost();
    const row = rowOf("parent");
    expect(
      within(row).getByRole("button", { name: `any of ${PARENTS} types` }),
    ).toBeInTheDocument();
    expect(row.parentElement!.textContent).toContain(
      `The parent of the TextFrame (${PARENTS} types).`,
    );
    expect(row.textContent).not.toContain("SignatureField");
  });

  it("the detail opens the full list, A–Z with a filter, and the help's run unfolds", () => {
    renderHost();
    const row = rowOf("parent");
    fireEvent.click(row);
    const box = row.parentElement!;
    const summary = within(box).getAllByRole("button", {
      name: new RegExp(`any of ${PARENTS} types`),
    });
    fireEvent.click(summary[summary.length - 1]);
    const filter = within(box).getByLabelText("Filter the types");
    fireEvent.change(filter, { target: { value: "spread" } });
    expect(
      within(box)
        .getAllByRole("link", { name: /Spread$/ })
        .map((a) => a.textContent),
    ).toEqual(["MasterSpread", "Spread"]);
    fireEvent.click(within(box).getByRole("button", { name: `${PARENTS} types` }));
    expect(within(box).getByRole("button", { name: "fold" })).toBeInTheDocument();
  });

  it("names a union from the hard-coded list", () => {
    expect(specialUnion("EventListener.parent")).toBe("any object with event listeners");
    expect(specialUnion("TextFrame.parent")).toBeUndefined();
    function Label() {
      const nav = useHistory({ cls: "TextFrame" });
      const ctx = useMemo(() => ({ model, prefs: DEFAULTS, nav }), [nav]);
      return (
        <InspectorProvider value={ctx}>
          <TypeLabel type={parentOf("TextFrame").type} owner="EventListener.parent" />
        </InspectorProvider>
      );
    }
    const { container } = render(<Label />);
    expect(container.textContent).toBe(`≈any object with event listeners · ${PARENTS}`);
  });
});

describe("round 4: a help run keeps names the dictionary lacks", () => {
  const isClass = (n: string) => model.byName.has(n);
  const known = Array.from({ length: 9 }, (_, i) => model.sorted[i * 60].name);

  it("folds one run when most of its names are classes, unknown ones included", () => {
    const text = `The parent (a ${[...known, "UIDBasedObject", "RootObject"].join(", ")}).`;
    const runs = helpParts(text, isClass).filter((p) => p.kind === "run");
    expect(runs).toHaveLength(1);
    expect(runs[0].kind === "run" && runs[0].names.length).toBe(11);
  });

  it("leaves a list of mostly unknown capitalised words alone", () => {
    const words = Array.from({ length: 12 }, (_, i) => `Word${i}`);
    const text = `See ${[...known.slice(0, 3), ...words].join(", ")}.`;
    expect(helpParts(text, isClass).every((p) => p.kind === "text")).toBe(true);
  });
});

describe("round 5: the article folds with its run; the current class leads the strip", () => {
  it("an unfolded run gets its article back", () => {
    renderHost();
    const row = screen
      .getAllByRole("button", { expanded: false })
      .find((b) => b.textContent?.startsWith("parent"))!;
    fireEvent.click(row);
    const box = row.parentElement!;
    fireEvent.click(within(box).getByRole("button", { name: `${PARENTS} types` }));
    expect(box.textContent).toMatch(/The parent of the TextFrame \(a Snippet, ComboBox/);
  });

  it("the current class is first in the strip, marked, and a move puts the new one first", () => {
    renderHost();
    const strip = () => screen.getByTitle("Scroll left").nextElementSibling as HTMLElement;
    const first = () => strip().firstElementChild as HTMLElement;
    expect(first().textContent).toBe("NTextFrame");
    expect(first().getAttribute("aria-current")).toBe("true");
    fireEvent.click(screen.getAllByRole("link", { name: "PageItem" })[0]);
    expect(first().textContent).toBe("NPageItem");
    expect((strip().children[1] as HTMLElement).textContent).toBe("NTextFrame");
    expect(strip().children[1].hasAttribute("aria-current")).toBe(false);
  });
});

describe("history and its strip", () => {
  it("the current class leads the strip after Back, then the others, latest first", () => {
    const stack = [{ cls: "A" }, { cls: "B" }, { cls: "C" }, { cls: "B", member: "x" }];
    expect(recentClasses(stack, 3)).toEqual(["B", "C", "A"]);
    expect(recentClasses(stack, 0)).toEqual(["A", "B", "C"]);
  });

  it(`keeps the last ${HISTORY_MAX} places; Back never lands on an empty one`, () => {
    const { result } = renderHook(() => useHistory({ cls: "C0" }));
    act(() => {
      for (let i = 1; i <= HISTORY_MAX + 10; i++) result.current.go({ cls: `C${i}` });
    });
    act(() => {
      for (let i = 0; i < HISTORY_MAX + 10; i++) result.current.back();
    });
    expect(result.current.loc.cls).toBe("C11");
    expect(result.current.canBack).toBe(false);
  });

  it("opens on Application, Back disabled; Alt+← and Alt+→ go back and forward", () => {
    render(view());
    expect(screen.getByLabelText("Go to a class or member")).toHaveValue("Application");
    expect(screen.getByTitle("Back (Alt+←)")).toBeDisabled();
    jumpTo("TextFrame");
    const root = document.querySelector('[data-view="inspector"]')!;
    fireEvent.keyDown(root, { key: "ArrowLeft", altKey: true });
    expect(screen.getByLabelText("Go to a class or member")).toHaveValue("Application");
    fireEvent.keyDown(root, { key: "ArrowRight", altKey: true });
    expect(screen.getByLabelText("Go to a class or member")).toHaveValue("TextFrame");
  });

  it("a link to a member opens it", () => {
    renderHost();
    jumpTo("TextFrame.move");
    const row = screen
      .getAllByRole("button", { expanded: true })
      .find((b) => b.textContent?.startsWith("undefined move("));
    expect(row).toBeDefined();
  });
});

describe("the dictionary's states in the Inspector", () => {
  it("shows nothing while the dictionary is checked, generated or fetched", () => {
    for (const status of [
      null,
      { state: "checking" },
      { state: "generating", done: 50, total: 1100 },
      READY,
    ] as (DictionaryStatusMessage | null)[]) {
      const { container, unmount } = render(view({ dictionary: null, status }));
      expect(container.textContent).toBe("");
      unmount();
    }
  });

  it("a failure says why and retries; a page that could not read it generates again", () => {
    const onRetry = vi.fn();
    const onRegenerate = vi.fn();
    const failed = render(
      view({
        dictionary: null,
        status: { state: "failed", message: "a modal dialog is open" },
        onRetry,
      }),
    );
    expect(screen.getByText("a modal dialog is open")).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "Retry" });
    // White is readable on accent-600 in every theme, on accent-500 it is not.
    expect(retry).toHaveClass("bg-accent-600", "text-on-accent-500");
    expect(retry).not.toHaveClass("bg-accent-500");
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    failed.unmount();
    render(view({ dictionary: null, readError: "could not be read", onRegenerate }));
    const again = screen.getByRole("button", { name: "Generate again" });
    expect(again).toHaveClass("bg-accent-600", "text-on-accent-500");
    expect(again).not.toHaveClass("bg-accent-500");
    fireEvent.click(again);
    expect(onRegenerate).toHaveBeenCalledTimes(1);
  });

  it("the class list's foot names the InDesign it is from; Regenerate is in Preferences only", () => {
    render(view());
    fireEvent.click(screen.getByTitle("Class list"));
    expect(
      screen.getByText(
        `Adobe InDesign ${dictionary.app.version} · ${dictionary.classes.length.toLocaleString("en")} classes`,
        {
          exact: false,
        },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Regenerate" })).toBeNull();
  });

  it("gives the panel an anchor for its toasts over the page, taking no pointer itself", () => {
    let anchor: HTMLElement | null = null;
    render(view({ toastAnchor: (el: HTMLElement | null) => (anchor = el) }));
    expect(anchor).not.toBeNull();
    expect(anchor!.dataset.part).toBe("toast-anchor");
    expect(anchor!).toHaveClass("absolute", "inset-0", "pointer-events-none");
    expect(anchor!).toHaveClass("console-scale");
    expect(anchor!.style.getPropertyValue("--console-font-size")).toBe("14px");
  });

  it("a class the new dictionary lacks says so, never shows another", () => {
    const { rerender } = render(view());
    jumpTo("TextFrame");
    const without: Dictionary = {
      ...dictionary,
      classes: dictionary.classes.filter((c) => c.name !== "TextFrame"),
    };
    rerender(view({ dictionary: without }));
    expect(screen.getByText(/This dictionary has no class named/).textContent).toBe(
      "This dictionary has no class named TextFrame.",
    );
    expect(screen.queryByText("The application.")).toBeNull();
    fireEvent.click(screen.getByTitle("Back (Alt+←)"));
    expect(screen.getByLabelText("Go to a class or member")).toHaveValue("Application");
  });
});

describe("Preferences › Inspector", () => {
  const names = (section: string) =>
    [...document.querySelectorAll(`[data-section="${section}"] [aria-expanded] > span:first-child`)]
      .map((e) => e.textContent ?? "")
      .filter(Boolean);

  it("members A–Z by default, or as declared; enum values always as declared", () => {
    renderHost();
    const props = cls("TextFrame").properties.map((m) => m.name);
    const az = [...props].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    expect(names("properties").slice(0, 5)).toEqual(az.slice(0, 5));
    jumpTo("Justification");
    const declared = cls("Justification").staticProperties.map((m) => m.name);
    expect(names("values").slice(0, 3)).toEqual(declared.slice(0, 3));
  });

  it("declared order keeps the dictionary's order", () => {
    renderHost({ ...DEFAULTS, memberOrder: "declared" });
    const props = cls("TextFrame").properties.map((m) => m.name);
    expect(names("properties").slice(0, 5)).toEqual(props.slice(0, 5));
  });

  it("help in the list: the first sentence, all of it, or none", () => {
    const help = cls("TextFrame").properties.find((m) => m.name === "absoluteFlip")!.help;
    const line = renderHost();
    expect(screen.getAllByTitle(help).length).toBeGreaterThan(0);
    line.unmount();
    const none = renderHost({ ...DEFAULTS, help: "none" });
    expect(screen.queryAllByTitle(help)).toHaveLength(0);
    expect(screen.queryByText(help)).toBeNull();
    none.unmount();
    renderHost({ ...DEFAULTS, help: "full" });
    expect(screen.getByText(help)).toBeInTheDocument();
  });

  it("enum codes show beside a value's number, or not", () => {
    const on = render(view());
    jumpTo("Justification");
    expect(screen.getAllByText("'left'").length).toBeGreaterThan(0);
    on.unmount();
    render(view({ settings: { ...DEFAULTS, enumCodes: false } }));
    jumpTo("Justification");
    expect(screen.queryAllByText("'left'")).toHaveLength(0);
  });

  it("advanced search answers type: only when on", () => {
    const field = () => screen.getByLabelText("Go to a class or member");
    const type = () => {
      fireEvent.focus(field());
      fireEvent.change(field(), { target: { value: "type:Swatch" } });
      return screen.queryByRole("listbox", { name: "Matches" });
    };
    const on = render(view());
    expect(type()).not.toBeNull();
    on.unmount();
    render(view({ settings: { ...DEFAULTS, advancedSearch: false } }));
    expect(type()).toBeNull();
  });

  it("text size and density set the content", () => {
    const { container } = render(
      view({ settings: { ...DEFAULTS, fontSize: 16, density: "comfortable" } }),
    );
    // Contrast is set for the whole panel, on <body>.
    const outer = container.querySelector<HTMLElement>(".console-scale")!;
    expect(outer.dataset.contrast).toBeUndefined();
    const scaled = [...container.querySelectorAll<HTMLElement>('[data-part="scaled"]')];
    expect(scaled.length).toBeGreaterThan(0);
    for (const el of scaled) {
      expect(el).toHaveClass("console-scale");
      expect(el.style.getPropertyValue("--console-font-size")).toBe(`${(16 * 14) / 12}px`);
      expect(el.style.getPropertyValue("--text-sm--line-height")).toBe("calc(20 * var(--scale))");
    }
  });

  it("the chrome keeps its size whatever the text size: only the content scales", () => {
    const { container } = render(view({ settings: { ...DEFAULTS, fontSize: 24 } }));
    const sizeOf = (el: Element) =>
      el.closest<HTMLElement>(".console-scale")!.style.getPropertyValue("--console-font-size");
    for (const chrome of [
      screen.getByLabelText("Go to a class or member"),
      screen.getByTitle("Class list"),
      screen.getByTitle("Preferences"),
      screen.getByTitle("Filter Application's members"),
      screen.getAllByRole("button", { current: true })[0],
    ])
      expect(sizeOf(chrome), chrome.outerHTML.slice(0, 60)).toBe("14px");
    const member = container.querySelector('[data-section="properties"] [aria-expanded]')!;
    expect(sizeOf(member)).toBe("28px");
    fireEvent.click(screen.getByTitle("Class list"));
    expect(sizeOf(screen.getByLabelText("Filter classes"))).toBe("14px");
    expect(sizeOf(screen.getAllByRole("option")[0])).toBe("28px");
  });
});

describe("review r-muzmqkl1", () => {
  it("history survives a new class list, fetched with no dictionary in between", () => {
    const { rerender } = render(view());
    jumpTo("TextFrame");
    jumpTo("PageItem");
    rerender(view({ dictionary: null }));
    rerender(view({ dictionary: { ...dictionary, classListHash: "another" } }));
    expect(screen.getByLabelText("Go to a class or member")).toHaveValue("PageItem");
    fireEvent.click(screen.getByTitle("Back (Alt+←)"));
    expect(screen.getByLabelText("Go to a class or member")).toHaveValue("TextFrame");
  });

  it("the class list works from the keyboard: a suite opens with Enter, a class is picked", async () => {
    render(view());
    fireEvent.click(screen.getByTitle("Class list"));
    const suite = screen
      .getAllByRole("button", { expanded: false })
      .find((b) => b.textContent?.startsWith("Text"))!;
    expect(suite.tagName).toBe("BUTTON");
    suite.focus();
    await userEvent.keyboard("{Enter}");
    expect(suite.getAttribute("aria-expanded")).toBe("true");
    await userEvent.keyboard(" ");
    expect(suite.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(suite);
    expect(suite.getAttribute("aria-expanded")).toBe("true");
    const option = screen.getAllByRole("option").find((o) => o.textContent === "NTextFrame")!;
    expect(option.tabIndex).toBe(0);
    fireEvent.keyDown(option, { key: "Enter" });
    expect(screen.getByLabelText("Go to a class or member")).toHaveValue("TextFrame");
    expect(screen.queryByLabelText("Filter classes")).toBeNull();
  });

  it("a section header is a button: click, Enter and Space fold it", async () => {
    render(view());
    const head = document.querySelector<HTMLElement>('[data-section="properties"] > button')!;
    expect(head.tagName).toBe("BUTTON");
    expect(head.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    head.focus();
    await userEvent.keyboard("{Enter}");
    expect(head.getAttribute("aria-expanded")).toBe("true");
    await userEvent.keyboard(" ");
    expect(head.getAttribute("aria-expanded")).toBe("false");
  });

  it("while the drawer is open the page behind it takes no input", () => {
    render(view());
    const page = () => document.querySelector("[data-view=inspector] [inert]");
    expect(page()).toBeNull();
    fireEvent.click(screen.getByTitle("Class list"));
    expect(page()).not.toBeNull();
    fireEvent.keyDown(screen.getByLabelText("Filter classes"), { key: "Escape" });
    expect(page()).toBeNull();
  });
});

describe("the gear and the clear buttons", () => {
  it("the gear beside the search field opens Preferences", () => {
    const onPreferences = vi.fn();
    render(view({ onPreferences }));
    const gear = screen.getByTitle("Preferences");
    expect(gear.previousElementSibling?.querySelector("input")).toBe(
      screen.getByLabelText("Go to a class or member"),
    );
    fireEvent.click(gear);
    expect(onPreferences).toHaveBeenCalledTimes(1);
  });

  it("a filter's × shows only with text, empties it and keeps the cursor in it", () => {
    renderHost();
    const filter = screen.getByLabelText("Filter TextFrame's members") as HTMLInputElement;
    const clear = () => within(filter.parentElement!).queryByRole("button", { name: "Clear" });
    expect(clear()).toBeNull();
    fireEvent.change(filter, { target: { value: "absolute" } });
    expect(screen.queryAllByText("allowOverrides")).toHaveLength(0);
    fireEvent.click(clear()!);
    expect(filter.value).toBe("");
    expect(document.activeElement).toBe(filter);
    expect(screen.getAllByText("allowOverrides").length).toBeGreaterThan(0);
    expect(clear()).toBeNull();
  });

  it("the search field's × shows only while typing, and empties the matches", () => {
    render(view());
    const field = screen.getByLabelText("Go to a class or member") as HTMLInputElement;
    const clear = () => within(field.parentElement!).queryByRole("button", { name: "Clear" });
    expect(clear()).toBeNull();
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "TextFr" } });
    expect(screen.getByRole("listbox", { name: "Matches" })).toBeInTheDocument();
    fireEvent.click(clear()!);
    expect(field.value).toBe("");
    expect(screen.queryByRole("listbox", { name: "Matches" })).toBeNull();
    expect(clear()).toBeNull();
  });

  it("the class list's filter has one too", () => {
    render(view());
    fireEvent.click(screen.getByTitle("Class list"));
    const filter = screen.getByLabelText("Filter classes") as HTMLInputElement;
    fireEvent.change(filter, { target: { value: "zzz" } });
    fireEvent.click(within(filter.parentElement!).getByRole("button", { name: "Clear" }));
    expect(filter.value).toBe("");
  });
});

describe("review r-muzo8oqb", () => {
  const field = () => screen.getByLabelText("Go to a class or member") as HTMLInputElement;

  it("a blur's late close does not close a field focused again", async () => {
    render(view());
    fireEvent.focus(field());
    fireEvent.blur(field());
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: "TextFr" } });
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.getByRole("listbox", { name: "Matches" })).toBeInTheDocument();
    expect(field().value).toBe("TextFr");
  });

  it("ArrowDown with no matches, then matches: Enter picks the first", () => {
    const { rerender } = render(view({ settings: { ...DEFAULTS, advancedSearch: false } }));
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: "type:Swatch" } });
    expect(screen.queryByRole("listbox", { name: "Matches" })).toBeNull();
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    rerender(view());
    const first = within(screen.getByRole("listbox", { name: "Matches" })).getAllByText(/\./)[0];
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(field().value).toBe(first.textContent!.replace(/\.$/, ""));
  });

  it("a click on the page beside the drawer closes it", () => {
    render(view());
    fireEvent.click(screen.getByTitle("Class list"));
    fireEvent.pointerDown(document.querySelector('[data-part="drawer-backdrop"]')!);
    expect(screen.queryByLabelText("Filter classes")).toBeNull();
  });

  it("Enter on a button inside a member row is the button's, not the row's", () => {
    renderHost();
    const row = screen
      .getAllByRole("button", { expanded: false })
      .find((b) => b.textContent?.startsWith("overriddenMasterPageItem"))!;
    fireEvent.keyDown(within(row).getByRole("button", { name: "+2" }), { key: "Enter" });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(row, { key: "Enter" });
    expect(row.getAttribute("aria-expanded")).toBe("true");
  });

  it("a link to a member the filter hides clears the filter", () => {
    renderHost();
    const filter = screen.getByLabelText("Filter TextFrame's members") as HTMLInputElement;
    fireEvent.change(filter, { target: { value: "absolute" } });
    jumpTo("TextFrame.move");
    expect(filter.value).toBe("");
    expect(
      screen
        .getAllByRole("button", { expanded: true })
        .some((b) => b.textContent?.includes(" move(")),
    ).toBe(true);
  });

  it("a class name linked in help opens with Enter", () => {
    renderHost();
    const member = cls("TextFrame").properties.find((m) =>
      [...m.help.matchAll(/[A-Z][A-Za-z0-9]*/g)].some(
        (w) => w[0] !== "TextFrame" && model.byName.has(w[0]),
      ),
    )!;
    const row = screen
      .getAllByRole("button", { expanded: false })
      .find((b) => b.textContent?.startsWith(member.name))!;
    fireEvent.click(row);
    const link = [...row.parentElement!.querySelectorAll<HTMLElement>("a.decoration-dotted")].find(
      (a) => a.textContent !== "TextFrame",
    )!;
    fireEvent.keyDown(link, { key: "Enter" });
    expect(field().value).toBe(link.textContent);
  });

  it("the current class's suite starts open and closes", () => {
    renderHost();
    fireEvent.click(screen.getByTitle("Class list"));
    const option = screen.getAllByRole("option").find((o) => o.textContent === "NTextFrame")!;
    const header = option.parentElement!.firstElementChild as HTMLElement;
    expect(header.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("help: the description, then its supplements", () => {
  function open(name: string) {
    const row = screen.getAllByRole("button", { expanded: false }).find((b) => {
      // A property row starts with its name; a method row with its return type (`undefined m(`).
      const t = b.textContent ?? "";
      return t.startsWith(name) || t.includes(` ${name}(`);
    })!;
    fireEvent.click(row);
    return row.parentElement!;
  }

  it("a note is its own paragraph, in italics, under a rule, and `Note` is no link", () => {
    // The dictionary has a Note class, so a linker would take `Note:` for a link to it.
    expect(model.byName.has("Note")).toBe(true);
    renderHost();
    const block = open("placeXML");
    const supplements = block.querySelector("[data-help-supplements]")!;
    expect(supplements.querySelector("[data-help-rule]")!.className).toContain("border-t");
    const note = supplements.querySelector('[data-help-kind="note"]')!;
    expect(note.className).toContain("italic");
    expect(note.textContent).toBe("Note: Replaces any existing content.");
    expect([...block.querySelectorAll("a")].filter((a) => a.textContent === "Note")).toHaveLength(
      0,
    );
    expect(screen.getByText("Places XML content into the specified object.")).toBeInTheDocument();
  });

  it("an argument's range and its (Optional) are supplements, in that order", () => {
    renderHost();
    const block = open("convertShape");
    const range = [...block.querySelectorAll('[data-help-kind="aside"]')].find((p) =>
      p.textContent?.startsWith("Range: "),
    )!;
    expect(range.textContent).toBe("Range: 3 to 100");
    const optional = range.parentElement!.lastElementChild!;
    expect(optional.getAttribute("data-help-kind")).toBe("optional");
    expect(optional.textContent).toBe("(Optional)");
    expect(
      [...block.querySelectorAll(".whitespace-pre-line")].some(
        (e) => !e.hasAttribute("data-help-kind") && e.textContent?.includes("(Optional)"),
      ),
    ).toBe(false);
  });

  it("the row's line is the description's first sentence; the title has every supplement", () => {
    renderHost();
    const placeXML = cls("TextFrame").methods.find((m) => m.name === "placeXML")!;
    expect(placeXML.help).toBe("Places XML content into the specified object.");
    expect(placeXML.supplements).toEqual([
      { kind: "note", label: "Note", text: "Replaces any existing content." },
    ]);
    // The title is compared as it is: a matcher would fold its line break.
    const line = [...document.querySelectorAll<HTMLElement>("[title]")].find(
      (e) =>
        e.getAttribute("title") ===
        "Places XML content into the specified object.\nNote: Replaces any existing content.",
    )!;
    expect(line.textContent).toBe("Places XML content into the specified object.");
    expect(line.textContent).not.toContain("Note");
  });

  it("help: search finds words in a supplement, and words in none find nothing", () => {
    const hits = search(model, "help:replaces any existing content", true);
    expect(hits.some((h) => h.member?.name === "placeXML")).toBe(true);
    expect(search(model, "help:qwertyuiop no such words", true)).toEqual([]);
    expect(
      search(model, "help:note: replaces", true).some((h) => h.member?.name === "placeXML"),
    ).toBe(true);
  });

  it("a help without supplements draws no rule", () => {
    renderHost();
    const block = open("absoluteFlip");
    expect(block.querySelector("[data-help-supplements]")).toBeNull();
  });
});

describe("a deep link scrolls when its row is there, not on a timer", () => {
  it("a member in a folded section: its section opens, then its open row scrolls to the centre", () => {
    const scrolled: Element[] = [];
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const had = proto.scrollIntoView;
    proto.scrollIntoView = vi.fn(function (this: Element, arg: unknown) {
      expect(arg).toEqual({ block: "center" });
      scrolled.push(this);
    });
    try {
      render(view());
      jumpTo("TextFrame");
      const header = screen
        .getAllByRole("button", { expanded: true })
        .find((b) => b.textContent?.startsWith("Methods"))!;
      fireEvent.click(header);
      expect(screen.queryAllByText("move")).toHaveLength(0);
      jumpTo("TextFrame.move");
      expect(scrolled).toHaveLength(1);
      expect(scrolled[0].querySelector('[aria-expanded="true"]')?.textContent).toMatch(/move/);
      fireEvent.click(
        screen
          .getAllByRole("button", { expanded: true })
          .find((b) => b.textContent?.startsWith("Properties"))!,
      );
      expect(scrolled).toHaveLength(1);
    } finally {
      proto.scrollIntoView = had;
    }
  });

  it("a class alone scrolls nothing (negative)", () => {
    const spy = vi.fn();
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const had = proto.scrollIntoView;
    proto.scrollIntoView = spy;
    try {
      render(view());
      jumpTo("PageItem");
      expect(spy).not.toHaveBeenCalled();
    } finally {
      proto.scrollIntoView = had;
    }
  });
});

describe("pre-1.0 batch 3: renders and keys", () => {
  it("useHistory gives one object while the history stays", () => {
    const { result, rerender } = renderHook(() => useHistory({ cls: "Application" }));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
    act(() => result.current.go({ cls: "TextFrame" }));
    expect(result.current).not.toBe(first);
    expect(result.current.loc.cls).toBe("TextFrame");
  });

  it("a panel render with the same props (a selection change) renders nothing of the Inspector", () => {
    // The panel passes stable callbacks, so these are stable too.
    const stable = { onRetry: () => {}, onRegenerate: () => {}, onPreferences: () => {} };
    let bump = () => {};
    function Panel() {
      const [, setN] = useState(0);
      bump = () => setN((n) => n + 1);
      const nav = useHistory({ cls: "TextFrame" });
      return view({ nav, ...stable });
    }
    render(<Panel />);
    const rows = vi.mocked(MemberRow);
    expect(rows.mock.calls.length).toBeGreaterThan(0);
    rows.mockClear();
    act(() => bump());
    expect(rows).not.toHaveBeenCalled();
    jumpTo("PageItem");
    expect(rows.mock.calls.length).toBeGreaterThan(0);
  });

  it("the jump field's arrows and Enter do nothing while its list does not show", () => {
    renderHost();
    const field = screen.getByLabelText("Go to a class or member");
    fireEvent.focus(field);
    expect(screen.queryByRole("listbox", { name: "Matches" })).toBeNull();
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
    expect(field).toHaveValue("TextFrame");
    jumpTo("PageItem");
    expect(field).toHaveValue("PageItem");
  });

  it("only a key scrolls the jump list: the pointer over a row does not", () => {
    const spy = vi.fn();
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const had = proto.scrollIntoView;
    proto.scrollIntoView = spy;
    try {
      renderHost();
      const field = screen.getByLabelText("Go to a class or member");
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: "text" } });
      const rows = screen.getByRole("listbox", { name: "Matches" }).children;
      expect(rows.length).toBeGreaterThan(2);
      spy.mockClear();
      fireEvent.mouseEnter(rows[2]);
      expect(spy).not.toHaveBeenCalled();
      fireEvent.keyDown(field, { key: "ArrowDown" });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      proto.scrollIntoView = had;
    }
  });

  it("after a pick, from the jump field or the class list, focus is on the class page", () => {
    renderHost();
    const page = () => document.querySelector('[data-part="class-page"]');
    expect(page()).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toBe(page());
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByTitle("Class list"));
    fireEvent.change(screen.getByLabelText("Filter classes"), { target: { value: "PageItem" } });
    fireEvent.click(
      screen.getAllByRole("option").find((o) => o.textContent?.endsWith("PageItem"))!,
    );
    expect(page()).not.toBeNull();
    expect(document.activeElement).toBe(page());
  });
});
