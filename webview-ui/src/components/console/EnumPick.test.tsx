import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ClassKind, DictClass, Member } from "../../../../types/dictionary";
import type { Envelope, ResultPath } from "../../../../types/messages";
import { InspectorLinksProvider, type InspectorLinks } from "./InspectorLink";
import { ValueTree } from "./ValueTree";
import { CopyMenuProvider } from "./CopyMenu";

// The engines print every enum that shares its name and number, `A.X| B.X`. The
// dictionary is shaped as InDesign 2025's, cut to what the cases need.

const typed = (name: string, types: string[]): Member => ({
  name,
  access: "readwrite",
  help: "",
  type: {
    declared: types[0],
    isArray: false,
    union: types.map((t) => ({ name: t, isArray: false, kind: "class" as const })),
    inferred: "declared",
  },
});

const value = (name: string): Member => ({ ...typed(name, ["Number"]), value: "1" });

function cls(
  name: string,
  kind: ClassKind,
  parts: { properties?: Member[]; values?: string[]; uses?: number } = {},
): DictClass {
  return {
    name,
    kind,
    help: "",
    properties: parts.properties ?? [],
    methods: [],
    staticProperties: (parts.values ?? []).map(value),
    staticMethods: [],
    relations: {
      subclasses: [],
      returnedBy: [],
      memberOf: Array.from({ length: parts.uses ?? 0 }, () => ({ className: "X", member: "x" })),
    },
  };
}

const DIRECTIONS = ["LEFT_TO_RIGHT", "RIGHT_TO_LEFT"];
const classes = new Map(
  [
    cls("Application", "class", { properties: [typed("activeDocument", ["Document"])] }),
    cls("Document", "class", {
      properties: [
        typed("documentPreferences", ["DocumentPreference"]),
        typed("pageTransition", ["PageTransition"]),
      ],
    }),
    cls("DocumentPreference", "class", {
      properties: [typed("pageBinding", ["PageBindingOptions"])],
    }),
    cls("PageTransition", "class", {
      properties: [typed("pageTransitionDirection", ["PageTransitionDirectionOptions"])],
    }),
    // The transition's enum is the more used: a guess picks it, so an exact pick of the other
    // proves the path chose.
    cls("PageBindingOptions", "enum", { values: DIRECTIONS, uses: 1 }),
    cls("PageTransitionDirectionOptions", "enum", { values: DIRECTIONS, uses: 5 }),
  ].map((c) => [c.name, c]),
);

const BINDING = "PageBindingOptions.LEFT_TO_RIGHT";
const TRANSITION = "PageTransitionDirectionOptions.LEFT_TO_RIGHT";
const SHARED = `${BINDING}| ${TRANSITION}`;
const E = (response: string): Envelope => ({ dataType: "ENUM", response });
const path = (root: string | undefined, ...names: string[]): ResultPath => ({
  ...(root === undefined ? {} : { root }),
  steps: names.map((name) => ({ kind: "prop" as const, name })),
});

function show(
  env: Envelope,
  where?: ResultPath,
  links: InspectorLinks | null = { classes, open: vi.fn() },
  source?: string,
) {
  const r = render(
    <InspectorLinksProvider value={links}>
      <ValueTree env={env} path={where} source={source} />
    </InspectorLinksProvider>,
  );
  return { ...r, open: links?.open };
}
const linkNames = () => screen.queryAllByRole("link").map((l) => l.textContent);
const more = () => document.querySelector("[data-enum-more]");
const list = () => document.querySelector<HTMLElement>('[data-part="enum-guess"]');

describe("an enum value names the enum it was read as", () => {
  it("exact: the owning class's property picks one enum, the engine's text kept in data-enum", () => {
    const { container } = show(
      E(SHARED),
      path("app", "activeDocument", "documentPreferences", "pageBinding"),
    );
    expect(linkNames()).toEqual([BINDING]);
    expect(more()).toBeNull();
    expect(container.querySelector("[data-enum]")?.getAttribute("data-enum")).toBe(SHARED);
    expect(container).not.toHaveTextContent("+");
  });

  it("exact against the guess: the other property picks the less used enum", () => {
    show(E(SHARED), path("app", "activeDocument", "pageTransition", "pageTransitionDirection"));
    expect(linkNames()).toEqual([TRANSITION]);
    show(E(SHARED), path("app", "activeDocument", "documentPreferences", "pageBinding"));
    expect(linkNames()).toEqual([TRANSITION, BINDING]);
  });

  it("named: a root the dictionary cannot place still names the enum by the property", () => {
    show(E(SHARED), path("myPrefs", "pageBinding"));
    expect(linkNames()).toEqual([BINDING]);
    expect(more()).toBeNull();
  });

  it("a guess says so: the likeliest in italics, then `or N others ▾`", () => {
    const { container } = show(E(SHARED));
    expect(linkNames()).toEqual([TRANSITION]);
    expect(container.querySelector("[data-enum-guess]")).toHaveClass("italic");
    expect(container.querySelector("[data-enum-guess]")).toHaveTextContent(TRANSITION);
    expect(more()?.textContent).toMatch(/^or 1 other ▾$/);
    expect(more()).toHaveAttribute("aria-expanded", "false");
    expect(list()).toBeNull();
  });

  it("the guess's opener looks clickable: the widget fill and padding; the pick itself does not", () => {
    const { container } = show(E(SHARED));
    expect(more()).toHaveClass("bg-widget-background-500", "px-gui-sm", "hover:bg-selected-500");
    expect(container.querySelector("[data-enum-guess]")).not.toHaveClass(
      "bg-widget-background-500",
    );
  });

  it("the count reads in the plural for more than one", () => {
    show(E(`${SHARED}| CornerOptions.LEFT_TO_RIGHT`));
    expect(more()?.textContent).toMatch(/^or 2 others ▾$/);
  });

  it("a click opens every candidate in a card, likeliest first, the pick marked, each a link", () => {
    const { open } = show(E(SHARED));
    fireEvent.click(more()!);
    expect(more()).toHaveAttribute("aria-expanded", "true");
    const card = list()!;
    expect(card).toHaveAttribute("role", "dialog");
    const items = within(card).getAllByRole("listitem");
    expect(items.map((li) => li.textContent?.replace("●", ""))).toEqual([TRANSITION, BINDING]);
    expect(items[0]).toHaveAttribute("aria-current", "true");
    expect(items[1]).not.toHaveAttribute("aria-current");
    expect(linkNames().filter((n) => n === BINDING)).toHaveLength(1);
    fireEvent.click(within(card).getByRole("link", { name: BINDING }));
    expect(open).toHaveBeenCalledWith({ cls: "PageBindingOptions", member: "LEFT_TO_RIGHT" });
    expect(list()).toBeNull();
  });

  it("the card takes focus on its first link, each candidate a tab stop", () => {
    show(E(SHARED));
    fireEvent.click(more()!);
    const links = within(list()!).getAllByRole("link");
    expect(document.activeElement).toBe(links[0]);
    for (const l of links) expect(l).toHaveAttribute("tabindex", "0");
    // Negative: the value's own link, outside the card, stays out of the tab order.
    const outside = screen.getAllByRole("link").find((l) => !list()!.contains(l));
    expect(outside).toHaveAttribute("tabindex", "-1");
  });

  it("focus leaving the card for the page closes it; focus moving within it does not", () => {
    show(E(SHARED));
    fireEvent.click(more()!);
    const [a, b] = within(list()!).getAllByRole("link");
    fireEvent.blur(a, { relatedTarget: b });
    expect(list()).not.toBeNull();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    fireEvent.blur(b, { relatedTarget: elsewhere });
    expect(list()).toBeNull();
    elsewhere.remove();
  });

  it("the card closes on Escape, a click outside, or its button again", () => {
    show(E(SHARED));
    fireEvent.click(more()!);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(list()).toBeNull();
    expect(more()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more()!);
    fireEvent.pointerDown(document.body);
    expect(list()).toBeNull();
    fireEvent.click(more()!);
    expect(list()).not.toBeNull();
    fireEvent.pointerDown(list()!);
    expect(list()).not.toBeNull();
    fireEvent.click(more()!);
    expect(list()).toBeNull();
  });

  it("a click on the guess does not reach its row (negative)", () => {
    const row = vi.fn();
    render(
      <InspectorLinksProvider value={{ classes, open: vi.fn() }}>
        <div onClick={row}>
          <ValueTree env={E(SHARED)} />
        </div>
      </InspectorLinksProvider>,
    );
    fireEvent.click(more()!);
    fireEvent.click(list()!);
    expect(row).not.toHaveBeenCalled();
  });

  it("a guess ranks first the enum the typed command echoes, in the value and its preview", () => {
    const source = "var b = prefs.pageBinding; b";
    const { container } = show(E(SHARED), undefined, undefined, source);
    expect(linkNames()).toEqual([BINDING]);
    expect(more()).toHaveTextContent("or 1 other");
    container.remove();
    const env: Envelope = { dataType: "ARRAY", response: [E(SHARED)] };
    const tree = show(env, undefined, undefined, source);
    expect(tree.container).toHaveTextContent(`[${BINDING}?]`);
  });

  it("the toggle is a button, so Enter works without a chord", () => {
    show(E(SHARED));
    expect(more()?.tagName).toBe("BUTTON");
    expect(more()).toHaveAttribute("type", "button");
    expect(more()).toHaveAttribute("aria-haspopup", "dialog");
  });

  it("an unknown property is a guess (negative)", () => {
    show(E(SHARED), path("app", "noSuchProperty"));
    expect(linkNames()).toEqual([TRANSITION]);
    expect(more()).toHaveTextContent("or 1 other");
  });

  it("X.properties: each key is named by X's class, open and in the collapsed preview", () => {
    const env: Envelope = { dataType: "OBJECT", response: { pageBinding: E(SHARED) } };
    const { container } = show(
      env,
      path("app", "activeDocument", "documentPreferences", "properties"),
    );
    expect(container).toHaveTextContent(`{pageBinding: ${BINDING}}`);
    expect(container).not.toHaveTextContent(TRANSITION);
    fireEvent.click(screen.getByRole("button"));
    expect(linkNames()).toEqual([BINDING]);
  });

  it("an object's keys name their values with no path at all, as a logged object", () => {
    const env: Envelope = {
      dataType: "OBJECT",
      response: { pageTransitionDirection: E(SHARED), other: E(SHARED) },
    };
    const { container } = show(env);
    expect(container).toHaveTextContent(
      `{pageTransitionDirection: ${TRANSITION}, other: ${TRANSITION}?}`,
    );
  });

  it("an array's items were read as the array was", () => {
    const env: Envelope = { dataType: "ARRAY", response: [E(SHARED), E(SHARED)] };
    const { container } = show(env, path("x", "pageBinding"));
    expect(container).toHaveTextContent(`[${BINDING}, ${BINDING}]`);
    fireEvent.click(screen.getByRole("button"));
    expect(linkNames()).toEqual([BINDING, BINDING]);
  });

  it("a value one enum owns is shown as sent, with no +N (negative)", () => {
    show(E(BINDING));
    expect(linkNames()).toEqual([BINDING]);
    expect(more()).toBeNull();
  });

  it("without a dictionary the engine's text stays whole (negative)", () => {
    const { container } = show(E(SHARED), path("myPrefs", "pageBinding"), null);
    expect(container.querySelector("[data-enum]")?.textContent).toBe(SHARED);
    expect(more()).toBeNull();
  });
});

describe("a copied enum value is the name the panel resolves", () => {
  let written: string[] = [];
  beforeEach(() => {
    written = [];
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: (t: string) => (written.push(t), Promise.resolve()) },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function copy(env: Envelope, as: string, where?: ResultPath, withDict = true) {
    render(
      <InspectorLinksProvider value={withDict ? { classes, open: vi.fn() } : null}>
        <CopyMenuProvider maxDepth={4} onToast={vi.fn()}>
          <ValueTree env={env} path={where} />
        </CopyMenuProvider>
      </InspectorLinksProvider>,
    );
    fireEvent.contextMenu(document.querySelector("[data-copy]")!);
    fireEvent.click(screen.getByRole("menuitem", { name: as }));
    await waitFor(() => expect(written).toHaveLength(1));
    return written[0];
  }

  it("exact by the result's path: the one enum", async () => {
    const where = path("app", "activeDocument", "documentPreferences", "pageBinding");
    expect(await copy(E(SHARED), "Copy as text", where)).toBe(BINDING);
  });

  it("exact by an object's key, inside a copied tree", async () => {
    const obj: Envelope = { dataType: "OBJECT", response: { pageBinding: E(SHARED) } };
    expect(JSON.parse(await copy(obj, "Copy as JSON"))).toEqual({ pageBinding: BINDING });
  });

  it("a guess copies every candidate, never the guess as fact (negative)", async () => {
    expect(await copy(E(SHARED), "Copy as text")).toBe(SHARED);
  });

  it("with no dictionary, the engine's text (negative)", async () => {
    const where = path("app", "activeDocument", "documentPreferences", "pageBinding");
    expect(await copy(E(SHARED), "Copy as text", where, false)).toBe(SHARED);
  });
});
