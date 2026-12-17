import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Dictionary, TypeInfo, TypeRef } from "../../../../types/dictionary";
import type { Envelope } from "../../../../types/messages";
import fixture from "../../dev/inspector-fixture.json";
import {
  CARD_DELAY_MS,
  copyText,
  InspectorLinksProvider,
  placeCard,
  type InspectorLinks,
} from "./InspectorLink";
import { ValueTree } from "./ValueTree";
import { typeText } from "../inspector/types";

// InDesign 21.6's dictionary as the harness serves it: Application, Justification, PageItem,
// TextFrame and TextFrames in full, the rest by name only.

const dictionary = fixture as unknown as Dictionary;
const classes = new Map(dictionary.classes.map((c) => [c.name, c]));

const S = (response: string): Envelope => ({ dataType: "STRING", response });
const reflInfo = (name: string, members: Record<string, Envelope> = {}): Envelope => ({
  dataType: "REFLINFO",
  response: { name, type: "readwrite", dataType: "any", members },
});

function show(env: Envelope, links: InspectorLinks | null = { classes, open: vi.fn() }) {
  const r = render(
    <InspectorLinksProvider value={links}>
      <ValueTree env={env} />
    </InspectorLinksProvider>,
  );
  return { ...r, open: links?.open };
}
const linkTo = (name: string) => document.querySelector(`[data-inspector-link="${name}"]`);

describe("console values link to the Inspector", () => {
  it("a DOM object's class opens its page", () => {
    const { open } = show({ dataType: "NATIVE", response: "TextFrame" });
    fireEvent.click(screen.getByRole("link", { name: "TextFrame" }));
    expect(open).toHaveBeenCalledWith({ cls: "TextFrame", member: undefined });
  });

  it("Enter on a focused link opens it too: never a chord only", () => {
    const { open } = show({ dataType: "NATIVE", response: "TextFrame" });
    fireEvent.keyDown(screen.getByRole("link", { name: "TextFrame" }), { key: "Enter" });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("a collection opens its collection class; its count is no link", () => {
    const { open, container } = show({ dataType: "COLLECTION", response: "TextFrames (3)" });
    expect(screen.getAllByRole("link")).toHaveLength(1);
    fireEvent.click(screen.getByRole("link", { name: "TextFrames" }));
    expect(open).toHaveBeenCalledWith({ cls: "TextFrames", member: undefined });
    expect(container).toHaveTextContent("TextFrames[3]");
  });

  it("an enum value opens its enum at that value", () => {
    const { open } = show({ dataType: "ENUM", response: "Justification.LEFT_ALIGN" });
    fireEvent.click(screen.getByRole("link"));
    expect(open).toHaveBeenCalledWith({ cls: "Justification", member: "LEFT_ALIGN" });
  });

  it("each enum of a shared value is its own link once its fold is open", () => {
    const text = "Justification.LEFT_ALIGN| Justification.CENTER_ALIGN";
    const { open, container } = show({ dataType: "ENUM", response: text });
    expect(container.querySelector("[data-enum]")?.getAttribute("data-enum")).toBe(text);
    fireEvent.click(container.querySelector("[data-enum-more]")!);
    const card = document.querySelector<HTMLElement>('[data-part="enum-guess"]')!;
    const links = within(card).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([
      "Justification.CENTER_ALIGN",
      "Justification.LEFT_ALIGN",
    ]);
    fireEvent.click(links[0]);
    expect(open).toHaveBeenCalledWith({ cls: "Justification", member: "CENTER_ALIGN" });
  });

  it("a name the dictionary lacks stays text (negative)", () => {
    show({ dataType: "NATIVE", response: "DomBase" });
    show({ dataType: "ENUM", response: "NoSuchEnum.X| Justification.NO_SUCH_VALUE" });
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("without a dictionary nothing links (negative)", () => {
    show({ dataType: "NATIVE", response: "TextFrame" }, null);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("TextFrame")).toBeInTheDocument();
  });
});

describe("reflections link to their class and its members", () => {
  const REFLECTION: Envelope = {
    dataType: "REFLECTION",
    response: {
      name: "Application",
      members: {
        properties: {
          dataType: "ARRAY",
          response: [
            reflInfo("activeDocument", { help: S("The front-most document.") }),
            reflInfo("noSuchMember"),
          ],
        },
        methods: {
          dataType: "ARRAY",
          response: [
            reflInfo("doScript", {
              arguments: { dataType: "ARRAY", response: [reflInfo("activeDocument")] },
            }),
          ],
        },
      },
    },
  };

  it("the class name links, and its click opens the page without toggling the row", () => {
    const { open } = show(REFLECTION);
    const row = screen.getByRole("button");
    fireEvent.click(screen.getByRole("link", { name: "Application" }));
    expect(open).toHaveBeenCalledWith({ cls: "Application", member: undefined });
    expect(row.nextElementSibling).toBeNull();
    fireEvent.click(row);
    expect(row.nextElementSibling).not.toBeNull();
  });

  it("a member's name links to Class.member; one the class lacks, and an argument, do not", () => {
    const { open } = show(REFLECTION);
    for (let pass = 0; pass < 4; pass++)
      for (const b of screen.getAllByRole("button")) if (!b.nextElementSibling) fireEvent.click(b);
    expect(screen.getAllByText("ReflectionInfo")).toHaveLength(4);
    expect(linkTo("Application.doScript")).not.toBeNull();
    expect(linkTo("Application.noSuchMember")).toBeNull();
    expect(
      document.querySelectorAll('[data-inspector-link="Application.activeDocument"]'),
    ).toHaveLength(1);
    fireEvent.click(linkTo("Application.activeDocument")!);
    expect(open).toHaveBeenCalledWith({ cls: "Application", member: "activeDocument" });
  });
});

describe("the hover card", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const card = () => document.querySelector<HTMLElement>('[data-part="hover-card"]');
  const hover = (el: Element) => {
    fireEvent.mouseEnter(el);
    act(() => vi.advanceTimersByTime(CARD_DELAY_MS));
  };

  it("shows only after the pointer rests on the link, and goes when it leaves", () => {
    show({ dataType: "NATIVE", response: "TextFrame" });
    const link = screen.getByRole("link");
    fireEvent.mouseEnter(link);
    act(() => vi.advanceTimersByTime(CARD_DELAY_MS - 1));
    expect(card()).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(card()).not.toBeNull();
    fireEvent.mouseLeave(link);
    act(() => vi.advanceTimersByTime(1000));
    expect(card()).toBeNull();
  });

  it("a pass over the link that does not rest shows nothing (negative)", () => {
    show({ dataType: "NATIVE", response: "TextFrame" });
    const link = screen.getByRole("link");
    fireEvent.mouseEnter(link);
    act(() => vi.advanceTimersByTime(100));
    fireEvent.mouseLeave(link);
    act(() => vi.advanceTimersByTime(1000));
    expect(card()).toBeNull();
  });

  it("stays while the pointer moves into it; Escape closes it", () => {
    show({ dataType: "NATIVE", response: "TextFrame" });
    const link = screen.getByRole("link");
    hover(link);
    fireEvent.mouseLeave(link);
    fireEvent.mouseEnter(card()!);
    act(() => vi.advanceTimersByTime(1000));
    expect(card()).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(card()).toBeNull();
  });

  it("a class: its help and how many members it has", () => {
    show({ dataType: "NATIVE", response: "Application" });
    hover(screen.getByRole("link"));
    const c = within(card()!);
    expect(c.getByText("The application.")).toBeInTheDocument();
    const app = dictionary.classes.find((k) => k.name === "Application")!;
    expect(card()).toHaveTextContent(
      `${app.properties.length} properties · ${app.methods.length} methods`,
    );
    expect(card()).toHaveTextContent("class");
  });

  it("a collection says what it holds", () => {
    show({ dataType: "COLLECTION", response: "TextFrames (3)" });
    hover(screen.getByRole("link"));
    expect(card()).toHaveTextContent("of TextFrame");
  });

  it("a member: its type and help", () => {
    const env: Envelope = {
      dataType: "REFLECTION",
      response: {
        name: "Application",
        members: { p: { dataType: "ARRAY", response: [reflInfo("activeDocument")] } },
      },
    };
    show(env);
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(screen.getAllByRole("button")[1]);
    hover(linkTo("Application.activeDocument")!);
    expect(card()).toHaveTextContent("Application.activeDocument");
    expect(card()).toHaveTextContent("Document");
    expect(card()).toHaveTextContent("The front-most document.");
  });

  it("a member's note is its own paragraph, under a rule, in italics", () => {
    const env: Envelope = {
      dataType: "REFLECTION",
      response: {
        name: "Application",
        members: { p: { dataType: "ARRAY", response: [reflInfo("transformPreferences")] } },
      },
    };
    show(env);
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(screen.getAllByRole("button")[1]);
    hover(linkTo("Application.transformPreferences")!);
    const note = card()!.querySelector('[data-help-kind="note"]')!;
    expect(note.className).toContain("italic");
    expect(note.textContent).toBe(
      "Note: Transforming includes rotation, scaling, flipping, and shearing.",
    );
    expect(card()!.querySelector("[data-help-rule]")).not.toBeNull();
    expect(card()).toHaveTextContent(
      "Transform preference properties that define default behaviors when transforming objects.",
    );
    const description = card()!.querySelector("[data-help-supplements]")!.previousElementSibling!;
    expect(description.textContent).not.toContain("Note");
    expect(description.textContent).not.toContain("shearing");
  });

  it("an enum: every value, the one in the result marked, each copyable", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    show({ dataType: "ENUM", response: "Justification.CENTER_ALIGN" });
    hover(screen.getByRole("link"));
    const rows = card()!.querySelectorAll("li");
    expect(rows).toHaveLength(9);
    expect(rows[0].textContent).toMatch(/^LEFT_ALIGNCopy$/);
    expect(card()).not.toHaveTextContent("1818584692");
    const here = card()!.querySelector('[aria-current="true"]')!;
    expect(here).toHaveTextContent("CENTER_ALIGN");
    await act(async () => {
      fireEvent.click(within(here as HTMLElement).getByRole("button", { name: "Copy" }));
    });
    expect(writeText).toHaveBeenCalledWith("Justification.CENTER_ALIGN");
    expect(here).toHaveTextContent("Copied");
  });

  it("Open in Inspector opens the place and closes the card; a click in it toggles no row", () => {
    const REFL: Envelope = {
      dataType: "REFLECTION",
      response: { name: "Application", members: { help: S("x") } },
    };
    const { open } = show(REFL);
    const row = screen.getByRole("button");
    hover(screen.getByRole("link"));
    fireEvent.click(card()!);
    expect(row.nextElementSibling).toBeNull();
    fireEvent.click(within(card()!).getByRole("button", { name: "Open in Inspector" }));
    expect(open).toHaveBeenCalledWith({ cls: "Application", member: undefined });
    expect(card()).toBeNull();
    expect(row.nextElementSibling).toBeNull();
  });
});

describe("the hover card, Vlad's refinements", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const card = () => document.querySelector<HTMLElement>('[data-part="hover-card"]');

  // jsdom inherits no custom property into getComputedStyle: the sizes themselves are measured in
  // the harness and the panel (test/ui/inspector.test.ts).
  it("scales as the console does: a .console-scale root of its own, outside the console's", () => {
    show({ dataType: "NATIVE", response: "TextFrame" });
    fireEvent.mouseEnter(screen.getByRole("link"));
    act(() => vi.advanceTimersByTime(CARD_DELAY_MS));
    expect(card()).toHaveClass("console-scale");
    expect(card()!.parentElement).toBe(document.body);
  });

  it("carries the console's font size, font, spacing and ligatures from where the link is", () => {
    const real = window.getComputedStyle;
    const vars: Record<string, string> = {
      "--console-font-size": "20px",
      "--font-mono": '"Fira Code", monospace',
      "--console-letter-spacing": "0",
    };
    const spy = vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      const cs = real(el, pseudo);
      if (!(el as Element).matches?.("[data-inspector-link]")) return cs;
      return {
        getPropertyValue: (n: string) => vars[n] ?? cs.getPropertyValue(n),
        fontVariantLigatures: "normal",
      } as unknown as CSSStyleDeclaration;
    });
    try {
      show({ dataType: "NATIVE", response: "TextFrame" });
      fireEvent.mouseEnter(screen.getByRole("link"));
      act(() => vi.advanceTimersByTime(CARD_DELAY_MS));
      const style = card()!.style;
      for (const [n, v] of Object.entries(vars)) expect(style.getPropertyValue(n), n).toBe(v);
      expect(style.fontVariantLigatures).toBe("normal");
    } finally {
      spy.mockRestore();
    }
  });

  it("Open in Inspector is on each theme's solid accent fill, not the light accent", () => {
    show({ dataType: "NATIVE", response: "TextFrame" });
    fireEvent.mouseEnter(screen.getByRole("link"));
    act(() => vi.advanceTimersByTime(CARD_DELAY_MS));
    const button = within(card()!).getByRole("button", { name: "Open in Inspector" });
    expect(button).toHaveClass("bg-accent-600", "text-on-accent-500");
    expect(button).not.toHaveClass("bg-accent-500");
  });
});

describe("placeCard: above the link, centred, the arrow over it", () => {
  const link = (left: number, top: number, w = 40, h = 16) => ({
    left,
    right: left + w,
    top,
    bottom: top + h,
  });

  it("sits above the link, centred on it, the arrow at its middle", () => {
    const p = placeCard(link(180, 300), 200, 100, 600, 400);
    expect(p.side).toBe("above");
    expect(p.top + 100).toBeLessThan(300);
    expect(p.left + 100).toBe(200);
    expect(p.left + p.arrowX).toBe(200);
  });

  it("goes below when there is no room above (negative)", () => {
    const p = placeCard(link(180, 40), 200, 100, 600, 400);
    expect(p.side).toBe("below");
    expect(p.top).toBeGreaterThan(56);
  });

  it("stays above, pinned to the top, when there is room neither way", () => {
    const p = placeCard(link(180, 60), 200, 300, 600, 340);
    expect(p).toMatchObject({ side: "above", top: 8 });
  });

  it("stays inside the panel at its edges, the arrow still over the link and on the card", () => {
    const l = placeCard(link(0, 300, 20), 200, 100, 600, 400);
    expect(l.left).toBe(8);
    // The arrow keeps clear of the card's corner, still over the link (0 to 20).
    expect(l.left + l.arrowX).toBeGreaterThan(8);
    expect(l.left + l.arrowX).toBeLessThan(20);
    const r = placeCard(link(580, 300, 20), 200, 100, 600, 400);
    expect(r.left + 200).toBe(592);
    expect(r.arrowX).toBeLessThanOrEqual(200 - 9);
    expect(r.arrowX).toBeGreaterThan(150);
  });
});

describe("the hover card, review r-muzqkwfc", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const cards = () => document.querySelectorAll('[data-part="hover-card"]');

  it("Escape before the card shows cancels it", () => {
    show({ dataType: "NATIVE", response: "TextFrame" });
    const link = screen.getByRole("link");
    fireEvent.focus(link);
    act(() => vi.advanceTimersByTime(100));
    fireEvent.keyDown(link, { key: "Escape" });
    act(() => vi.advanceTimersByTime(1000));
    expect(cards()).toHaveLength(0);
  });

  it("a resize of the panel closes the card", () => {
    show({ dataType: "NATIVE", response: "TextFrame" });
    fireEvent.mouseEnter(screen.getByRole("link"));
    act(() => vi.advanceTimersByTime(CARD_DELAY_MS));
    expect(cards()).toHaveLength(1);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(cards()).toHaveLength(0);
  });

  it("one card at a time: a second link's card closes the first", () => {
    show({ dataType: "NATIVE", response: "TextFrame" });
    show({ dataType: "NATIVE", response: "Application" });
    const [a, b] = screen.getAllByRole("link");
    fireEvent.mouseEnter(a);
    act(() => vi.advanceTimersByTime(CARD_DELAY_MS));
    // Focus moves on while the pointer still rests on the first.
    fireEvent.focus(b);
    act(() => vi.advanceTimersByTime(CARD_DELAY_MS));
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toHaveAttribute("aria-label", "Application");
  });

  it("a link in a row's header takes no tab stop (Vlad, 2026-11-26); focused by a click, Enter and Space open the page, not the row", () => {
    const { open } = show({
      dataType: "REFLECTION",
      response: { name: "Application", members: { help: S("x") } },
    });
    const row = screen.getByRole("button");
    const link = screen.getByRole("link", { name: "Application" });
    expect(link).toHaveAttribute("tabindex", "-1");
    link.focus();
    expect(document.activeElement).toBe(link);
    fireEvent.keyDown(link, { key: "Enter" });
    fireEvent.keyDown(link, { key: " " });
    expect(open).toHaveBeenCalledTimes(2);
    expect(row.nextElementSibling).toBeNull();
  });

  it("no link in a value takes a tab stop: a large result is not dozens of Tabs", () => {
    show({
      dataType: "ARRAY",
      response: [
        { dataType: "NATIVE", response: "TextFrame" },
        { dataType: "NATIVE", response: "Application" },
      ],
    });
    fireEvent.click(screen.getByRole("button"));
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(2);
    for (const l of links) expect(l).toHaveAttribute("tabindex", "-1");
  });
});

describe("copyText", () => {
  afterEach(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  it("falls back to execCommand where the webview has no clipboard API", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    expect(await copyText("A.B")).toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("says so when neither works (negative)", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
      configurable: true,
    });
    Object.defineProperty(document, "execCommand", { value: () => false, configurable: true });
    expect(await copyText("A.B")).toBe(false);
  });

  it("leaves no textarea behind when execCommand throws (review r-muzqkwfc)", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    Object.defineProperty(document, "execCommand", {
      value: () => {
        throw new Error("no");
      },
      configurable: true,
    });
    expect(await copyText("A.B")).toBe(false);
    expect(document.querySelector("textarea")).toBeNull();
  });
});

describe("typeText: a type on one line, as the Inspector's rows summarise it", () => {
  const ref = (name: string, kind: TypeRef["kind"] = "class"): TypeRef => ({
    name,
    isArray: false,
    kind,
  });
  const t = (union: TypeRef[], over: Partial<TypeInfo> = {}): TypeInfo => ({
    declared: "varies=any",
    isArray: false,
    union,
    inferred: "full",
    ...over,
  });

  it("names up to four types, then three and +N, and more than ten by count", () => {
    expect(typeText(t([ref("Document")], { inferred: "declared" }))).toBe("Document");
    expect(typeText(t(["A", "B", "C", "D"].map((n) => ref(n))))).toBe("A | B | C | D");
    expect(typeText(t(["A", "B", "C", "D", "E"].map((n) => ref(n))))).toBe("A | B | C | +2");
    expect(typeText(t([..."ABCDEFGHIJK"].map((n) => ref(n))))).toBe("any of 11 types");
  });

  it("arrays, units, any and a method returning nothing", () => {
    expect(typeText(t([{ ...ref("Number", "primitive"), isArray: true, count: 4 }]))).toBe(
      "Number[4]",
    );
    expect(typeText(t([ref("Number", "primitive")], { measurementUnit: true }))).toBe("Unit");
    expect(typeText(t([], { inferred: "none", isArray: true }))).toBe("any[]");
    expect(typeText(t([], { declared: "undefined", inferred: "declared" }))).toBe("undefined");
  });
});
