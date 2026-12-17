import { describe, expect, it, vi } from "vite-plus/test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ValueTree } from "./ValueTree";
import type { Envelope } from "../../../../types/messages";
import { itemScope, keyScope, NO_HINT } from "../../utils/enum-resolve";

// Counts the item scopes built: one per row the tree makes for a list's items.
vi.mock(import("../../utils/enum-resolve"), async (original) => {
  const real = await original();
  return { ...real, itemScope: vi.fn(real.itemScope) };
});

const S = (response: string): Envelope => ({ dataType: "STRING", response });
const N = (response: number): Envelope => ({ dataType: "NUMBER", response });
const OBJ: Envelope = { dataType: "OBJECT", response: { name: S("doc"), pages: N(1) } };
const ARR: Envelope = { dataType: "ARRAY", response: [N(1), N(2), N(3)] };

describe("ValueTree: objects and arrays", () => {
  it("a collapsed object shows its preview, and no children", () => {
    const { container } = render(<ValueTree env={OBJ} />);
    expect(container).toHaveTextContent('{name: "doc", pages: 1}');
    expect(screen.queryByText("Object")).toBeNull();
    expect(screen.queryByText("name:")).toBeNull();
  });

  it("expanding an object shows the kind token Object and one row per key", async () => {
    render(<ValueTree env={OBJ} />);
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByText("Object")).toBeInTheDocument();
    expect(screen.getByText("name:")).toBeInTheDocument();
    expect(screen.getByText('"doc"')).toBeInTheDocument();
    expect(screen.getByText("pages:")).toBeInTheDocument();
    expect(screen.queryByText('{name: "doc", pages: 1}')).toBeNull();
  });

  it("expanding an array shows Array(n) and index labels; a second click collapses it", async () => {
    render(<ValueTree env={ARR} />);
    const row = screen.getByRole("button");
    expect(row).toHaveTextContent("[1, 2, 3]");
    await userEvent.click(row);
    expect(screen.getByText("Array(3)")).toBeInTheDocument();
    expect(screen.getByText("0:")).toBeInTheDocument();
    expect(screen.getByText("2:")).toBeInTheDocument();
    await userEvent.click(row);
    expect(screen.queryByText("Array(3)")).toBeNull();
    expect(screen.queryByText("0:")).toBeNull();
  });

  it("an empty array and an empty object still render a row, not nothing", () => {
    const { container } = render(
      <>
        <ValueTree env={{ dataType: "ARRAY", response: [] }} />
        <ValueTree env={{ dataType: "OBJECT", response: {} }} />
      </>,
    );
    expect(container).toHaveTextContent("[]");
    expect(container).toHaveTextContent("{}");
  });

  it("a preview stops at five children and says there are more", () => {
    const seven: Envelope = { dataType: "ARRAY", response: [1, 2, 3, 4, 5, 6, 7].map(N) };
    render(<ValueTree env={seven} />);
    expect(screen.getByRole("button")).toHaveTextContent("[1, 2, 3, 4, 5, …]");
  });

  it("a tree's opener looks clickable: the widget fill, padding, the selection on hover", async () => {
    render(<ValueTree env={OBJ} />);
    const opener = screen.getByRole("button");
    expect(opener).toHaveClass("bg-widget-background-500", "px-gui-sm", "hover:bg-selected-500");
    expect(opener).toHaveClass("w-fit", "max-w-full");
    await userEvent.click(opener);
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("a plain value is no button and has no fill", () => {
    const { container } = render(<ValueTree env={S("x")} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector(".bg-widget-background-500")).toBeNull();
  });

  it("the depth guard's marker renders as nesting too deep", () => {
    render(<ValueTree env={{ dataType: "NTD", response: "NESTING TOO DEEP" }} />);
    expect(screen.getByText("… (nesting too deep)")).toBeInTheDocument();
  });
});

describe("ValueTree: DOM kinds", () => {
  it("a NATIVE value is a chip carrying its class", () => {
    render(<ValueTree env={{ dataType: "NATIVE", response: "TextFrame" }} />);
    const chip = screen.getByText("TextFrame");
    expect(chip).toHaveAttribute("data-native-class", "TextFrame");
    expect(chip.className).toMatch(/bg-value-native\/10/);
  });

  it("a COLLECTION is its class as a chip, then its length as the console's detail", () => {
    const { container } = render(
      <ValueTree env={{ dataType: "COLLECTION", response: "Pages (3)" }} />,
    );
    const chip = screen.getByText("Pages");
    expect(chip).toHaveAttribute("data-native-class", "Pages");
    expect(chip.className).toMatch(/bg-value-collection\/10/);
    expect(container).toHaveTextContent("Pages[3]");
  });

  it("an ENUM carries its name", () => {
    render(<ValueTree env={{ dataType: "ENUM", response: "AnchorPosition.CENTER_ANCHOR" }} />);
    expect(screen.getByText("AnchorPosition.CENTER_ANCHOR")).toHaveAttribute(
      "data-enum",
      "AnchorPosition.CENTER_ANCHOR",
    );
  });
});

describe("ValueTree: errors", () => {
  const ERR: Envelope = {
    dataType: "ERROR",
    response: { name: "Error", message: "boom", line: 2, stack: "at inner (line 2)" },
  };

  it("a thrown error is red, with its line and stack", () => {
    const { container } = render(<ValueTree env={ERR} thrown />);
    expect(container.firstElementChild?.className).toMatch(/text-error-500/);
    expect(container).toHaveTextContent("Error: boom (line 2)");
    expect(screen.getByText("at inner (line 2)")).toBeInTheDocument();
  });

  it("an error as a value is data: no red, no line, no stack", () => {
    const { container } = render(<ValueTree env={ERR} />);
    expect(container).toHaveTextContent("Error: boom");
    expect(container).not.toHaveTextContent("line 2");
    expect(container.innerHTML).not.toMatch(/text-error/);
  });
});

describe("ValueTree: more value types", () => {
  const leaf = (env: Envelope) => render(<ValueTree env={env} />).container;
  const colourOf = (el: Element | null | undefined) =>
    el?.className.match(/text-value-[a-z]+/)?.[0];
  const info = (
    name: string,
    type: string,
    dataType: string,
    members: Record<string, Envelope> = {},
  ): Envelope => ({ dataType: "REFLINFO", response: { name, type, dataType, members } });

  it.for([
    [{ dataType: "NUMBER", response: "NaN" }, "NaN"],
    [{ dataType: "NUMBER", response: "-Infinity" }, "-Infinity"],
    [{ dataType: "BIGINT", response: "12" }, "12n"],
    [{ dataType: "SYMBOL", response: "Symbol(s)" }, "Symbol(s)"],
    [{ dataType: "PROMISE", response: "Promise" }, "Promise"],
    [{ dataType: "UNITVALUE", response: "12 mm" }, "UnitValue[12 mm]"],
    [{ dataType: "FILE", response: "C:\\a\\b.txt" }, "File[C:\\a\\b.txt]"],
    [{ dataType: "FOLDER", response: "C:\\a" }, "Folder[C:\\a]"],
    [{ dataType: "INSTANCE", response: { className: "Socket" } }, "Socket"],
    [
      { dataType: "INSTANCE", response: { className: "ScriptUIFont", text: "Tahoma:12" } },
      "ScriptUIFont[Tahoma:12]",
    ],
  ] as [Envelope, string][])("%j renders as %s", ([env, text]) => {
    expect(leaf(env)).toHaveTextContent(text);
  });

  it("primitives and functions are bold; other kinds are not (negative)", () => {
    const bold = (env: Envelope) =>
      /\bfont-bold\b/.test(leaf(env).querySelector("[class*=text-value-]")?.className ?? "");
    for (const env of [
      S("s"),
      N(1),
      { dataType: "BOOLEAN", response: true },
      { dataType: "BIGINT", response: "1" },
      { dataType: "SYMBOL", response: "Symbol()" },
      { dataType: "NULL", response: "null" },
      { dataType: "UNDEFINED", response: "undefined" },
    ] as Envelope[]) {
      expect(bold(env), env.dataType).toBe(true);
    }
    for (const env of [
      { dataType: "DATE", response: "today" },
      { dataType: "REGEXP", response: "/a/" },
      { dataType: "UKN", response: "?" },
    ] as Envelope[]) {
      expect(bold(env), env.dataType).toBe(false);
    }
    // A function is bold too; a chipped kind's detail is not.
    expect(bold({ dataType: "FUNCTION", response: { name: "f" } })).toBe(true);
    const file = leaf({ dataType: "FILE", response: "a" }).querySelector("[data-detail]");
    expect(file?.className).not.toMatch(/\bfont-bold\b/);
  });

  it("XML is a chip, then its source keeping its lines; it previews on one line", () => {
    const xml: Envelope = { dataType: "XML", response: "<a>\n  <b>t</b>\n</a>" };
    const shown = leaf(xml);
    expect(shown.querySelector("[data-chip]")).toHaveTextContent("XML");
    const source = shown.querySelector("[data-detail]");
    expect(source?.textContent).toBe("<a>\n  <b>t</b>\n</a>");
    expect(source?.className).toMatch(/whitespace-pre-wrap/);
    render(<ValueTree env={{ dataType: "ARRAY", response: [xml] }} />);
    expect(screen.getByRole("button")).toHaveTextContent("[XML <a><b>t</b></a>]");
  });

  it("a Set previews its values and expands like an array", async () => {
    const set: Envelope = { dataType: "SET", response: [N(1), S("a")] };
    render(<ValueTree env={set} />);
    const row = screen.getByRole("button");
    expect(row).toHaveTextContent('Set(2){1, "a"}');
    await userEvent.click(row);
    expect(screen.getByText("Set(2)")).toBeInTheDocument();
    expect(screen.getByText("1:")).toBeInTheDocument();
  });

  it("a Map previews key => value and expands one row per entry", async () => {
    const obj: Envelope = { dataType: "OBJECT", response: { k: N(2) } };
    const map: Envelope = {
      dataType: "MAP",
      response: [
        [S("a"), N(1)],
        [obj, S("o")],
      ],
    };
    render(<ValueTree env={map} />);
    const row = screen.getByRole("button");
    expect(row).toHaveTextContent('Map(2){"a" => 1, {k: 2} => "o"}');
    await userEvent.click(row);
    expect(screen.getByText("Map(2)")).toBeInTheDocument();
    expect(screen.getByText('"a" =>')).toBeInTheDocument();
    expect(screen.getByText("{k: 2} =>")).toBeInTheDocument();
    expect(screen.getByText('"o"')).toBeInTheDocument();
  });

  it("an empty Map and Set still render a row", () => {
    const { container } = render(
      <>
        <ValueTree env={{ dataType: "MAP", response: [] }} />
        <ValueTree env={{ dataType: "SET", response: [] }} />
      </>,
    );
    expect(container).toHaveTextContent("Map(0){}");
    expect(container).toHaveTextContent("Set(0){}");
  });

  it('a class instance\'s object shows Object "its class", collapsed and expanded', async () => {
    render(<ValueTree env={{ dataType: "OBJECT", className: "n", response: { a: N(1) } }} />);
    const row = screen.getByRole("button");
    expect(row).toHaveTextContent('Object "n"{a: 1}');
    expect(screen.getByText('Object "n"')).toHaveAttribute("data-chip");
    await userEvent.click(row);
    expect(screen.getByText('Object "n"')).toBeInTheDocument();
  });

  it("a plain object has no class chip (negative)", () => {
    const { container } = render(<ValueTree env={{ dataType: "OBJECT", response: { a: N(1) } }} />);
    expect(container.querySelector("[data-chip]")).toBeNull();
  });

  describe("chip and detail: what the engine returned, then the console's help", () => {
    const CHIPPED: [Envelope, string, string | undefined][] = [
      [{ dataType: "FILE", response: "C:\\a.txt" }, "File", "C:\\a.txt"],
      [{ dataType: "FOLDER", response: "C:\\" }, "Folder", "C:\\"],
      [{ dataType: "UNITVALUE", response: "12 mm" }, "UnitValue", "12 mm"],
      [{ dataType: "INSTANCE", response: { className: "Font", text: "Tahoma" } }, "Font", "Tahoma"],
      [{ dataType: "INSTANCE", response: { className: "Socket" } }, "Socket", undefined],
      [{ dataType: "PROMISE", response: "Promise" }, "Promise", undefined],
      [{ dataType: "NATIVE", response: "Page" }, "Page", undefined],
    ];

    it.for(CHIPPED)(
      "%j: a bold tinted chip, then the detail in italic brackets",
      ([env, chip, detail]) => {
        const shown = leaf(env);
        const c = shown.querySelector("[data-chip]");
        expect(c?.textContent).toBe(chip);
        expect(c?.className).toMatch(/\bfont-bold\b/);
        expect(c?.className).toMatch(/\bbg-value-[a-z]+\/10\b/);
        const d = shown.querySelector("[data-detail]");
        if (detail === undefined) {
          expect(d).toBeNull();
        } else {
          expect(d?.textContent).toBe(`[${detail}]`);
          expect(d?.className).toMatch(/\bitalic\b/);
        }
      },
    );

    it.for([
      S("s"),
      N(1),
      { dataType: "ARRAY", response: [] },
      { dataType: "OBJECT", response: {} },
    ] as Envelope[])("%j shows as itself: no chip (negative)", (env) => {
      expect(leaf(env).querySelector("[data-chip]")).toBeNull();
    });
  });

  describe("polyfill tags", () => {
    it.for([
      { dataType: "FUNCTION", response: { name: "map" }, polyfill: true },
      { dataType: "MAP", response: [], polyfill: true },
      { dataType: "SET", response: [], polyfill: true },
      { dataType: "OBJECT", response: {}, polyfill: true },
    ] as Envelope[])("a polyfilled $dataType carries the tag and its explanation", (env) => {
      const tag = leaf(env).querySelector("[data-polyfill]");
      expect(tag).toHaveTextContent("polyfill");
      expect(tag?.getAttribute("title")).toMatch(/not native to ExtendScript/);
    });

    it.for([
      { dataType: "FUNCTION", response: { name: "map" } },
      { dataType: "MAP", response: [] },
      { dataType: "OBJECT", response: {} },
    ] as Envelope[])("a native $dataType has no tag (negative)", (env) => {
      expect(leaf(env).querySelector("[data-polyfill]")).toBeNull();
    });
  });

  describe("Reflection and ReflectionInfo", () => {
    const move = info("move", "method", "Thing", {
      arguments: {
        dataType: "ARRAY",
        response: [info("to", "argument", "Array of Number"), info("by", "argument", "Number")],
      },
      description: S("Moves it."),
      help: S("Move."),
    });
    const reflection: Envelope = {
      dataType: "REFLECTION",
      response: {
        name: "Thing",
        members: {
          description: S("A thing."),
          properties: { dataType: "ARRAY", response: [info("size", "readonly", "Number")] },
          methods: { dataType: "ARRAY", response: [move] },
        },
      },
    };
    const rowsOf = (container: HTMLElement) =>
      [...container.querySelectorAll("button + div > *")].map((el) => el.textContent);

    it("a Reflection: chip, [name], kept when expanded; lists labelled by member name", async () => {
      render(<ValueTree env={reflection} />);
      const row = screen.getByRole("button");
      expect(row).toHaveTextContent("Reflection[Thing]");
      await userEvent.click(row);
      expect(row).toHaveTextContent("Reflection[Thing]");
      expect(screen.getByText("properties:").parentElement).toHaveTextContent("[size]");
      await userEvent.click(screen.getByText("methods:"));
      expect(screen.getByText("move:")).toBeInTheDocument();
    });

    it("an expanded Reflection's first line is its description, not repeated as a row", async () => {
      const { container } = render(<ValueTree env={reflection} />);
      await userEvent.click(screen.getByRole("button"));
      const rows = rowsOf(container);
      expect(rows[0]).toBe("A thing.");
      expect(container.querySelector("[data-about]")?.className).toMatch(/\bitalic\b/);
      expect(rows.some((r) => r?.startsWith("description:"))).toBe(false);
    });

    it("a ReflectionInfo follows the same mechanism: chip, [name], expandable", async () => {
      render(<ValueTree env={info("size", "readonly", "Number")} />);
      const row = screen.getByRole("button");
      expect(row).toHaveTextContent("ReflectionInfo[size]");
      expect(screen.getByText("ReflectionInfo")).toHaveAttribute("data-chip");
      await userEvent.click(row);
      expect(row).toHaveTextContent("ReflectionInfo[size]");
    });

    it("an expanded ReflectionInfo: description first, then type, dataType, its members", async () => {
      const { container } = render(<ValueTree env={move} />);
      await userEvent.click(screen.getByRole("button"));
      expect(rowsOf(container)).toEqual([
        "Moves it.",
        'type:"method"',
        'dataType:"Thing"',
        "arguments:[to, by]",
        'help:"Move."',
      ]);
    });

    it("with an empty description, the first line is its help, not repeated as a row", async () => {
      const m = info("go", "method", "any", { description: S(""), help: S("Go.") });
      const { container } = render(<ValueTree env={m} />);
      await userEvent.click(screen.getByRole("button"));
      const rows = rowsOf(container);
      expect(rows[0]).toBe("Go.");
      expect(rows.some((r) => r?.startsWith("help:"))).toBe(false);
    });

    it("with neither, there is no first line (negative)", async () => {
      const { container } = render(<ValueTree env={info("size", "readonly", "Number")} />);
      await userEvent.click(screen.getByRole("button"));
      expect(container.querySelector("[data-about]")).toBeNull();
      expect(rowsOf(container)).toEqual(['type:"readonly"', 'dataType:"Number"']);
    });

    it("a description that is not text is a plain row, not the first line (negative)", async () => {
      const odd = info("x", "readwrite", "any", { description: N(3) });
      const { container } = render(<ValueTree env={odd} />);
      await userEvent.click(screen.getByRole("button"));
      expect(container.querySelector("[data-about]")).toBeNull();
      expect(rowsOf(container)).toContain("description:3");
    });

    it("a method's arguments expand to ReflectionInfos labelled by name", async () => {
      render(<ValueTree env={move} />);
      await userEvent.click(screen.getByRole("button"));
      await userEvent.click(screen.getByText("arguments:"));
      expect(screen.getByText("to:")).toBeInTheDocument();
      expect(screen.getAllByText("ReflectionInfo").length).toBeGreaterThan(1);
    });
  });

  describe("a value that is not a well-formed envelope", () => {
    it.for([
      { dataType: "FUTURE_KIND", response: 1 },
      { dataType: "ARRAY", response: "not a list" },
      { dataType: "REFLECTION", response: { name: "x" } },
      { response: "no type" },
      null,
      "text",
    ] as unknown[])("%j renders as its text, not a crash", (bad) => {
      const { container } = render(<ValueTree env={bad as Envelope} />);
      expect(container.textContent).not.toBe("");
      expect(container.querySelector("[class*=text-value-ukn]")).not.toBeNull();
    });

    it("damage inside a tree stays in its own row", async () => {
      const env = {
        dataType: "ARRAY",
        response: [N(1), { dataType: "MAP", response: [null] }, { dataType: "BOGUS" }],
      } as unknown as Envelope;
      const { container } = render(<ValueTree env={env} />);
      await userEvent.click(screen.getAllByRole("button")[0]);
      expect(container).toHaveTextContent("0:1");
      expect(container).toHaveTextContent('{"dataType":"BOGUS"}');
    });

    it("a value that throws while rendering is caught by the guard", () => {
      const evil = {
        dataType: "STRING",
        get response(): string {
          throw new Error("x");
        },
      } as unknown as Envelope;
      const { container } = render(<ValueTree env={evil} />);
      expect(container).toHaveTextContent("This value could not be shown");
    });
  });

  it("every type takes its own token, and no two types share one", () => {
    const envs: Envelope[] = [
      S("s"),
      N(1),
      { dataType: "BOOLEAN", response: true },
      { dataType: "BIGINT", response: "1" },
      { dataType: "SYMBOL", response: "Symbol()" },
      { dataType: "REGEXP", response: "/a/" },
      { dataType: "NULL", response: "null" },
      { dataType: "UNDEFINED", response: "undefined" },
      { dataType: "DATE", response: "today" },
      { dataType: "FUNCTION", response: { name: "f" } },
      { dataType: "ENUM", response: "A.B" },
      { dataType: "NATIVE", response: "Page" },
      { dataType: "COLLECTION", response: "Pages (1)" },
      { dataType: "PROMISE", response: "Promise" },
      { dataType: "INSTANCE", response: { className: "Socket" } },
      { dataType: "FILE", response: "a" },
      { dataType: "FOLDER", response: "b" },
      { dataType: "XML", response: "<a/>" },
      { dataType: "UNITVALUE", response: "1 pt" },
      info("f", "method", "any"),
      { dataType: "UKN", response: "?" },
      { dataType: "NTD", response: "NESTING TOO DEEP" },
    ];
    const leaves = envs.map((env) => colourOf(leaf(env).querySelector("[class*=text-value-]")));
    const rows = (["ARRAY", "OBJECT", "MAP", "SET", "REFLECTION"] as const).map((dataType) => {
      const env = (
        dataType === "OBJECT"
          ? { dataType, response: {} }
          : dataType === "REFLECTION"
            ? { dataType, response: { name: "X", members: { a: N(1) } } }
            : { dataType, response: [] }
      ) as Envelope;
      return colourOf(leaf(env).querySelector("button span:nth-child(2)"));
    });
    const all = [...leaves, ...rows];
    expect(all).toEqual(
      [...envs.map((e) => e.dataType), "ARRAY", "OBJECT", "MAP", "SET", "REFLECTION"].map(
        (t) => `text-value-${t.toLowerCase()}`,
      ),
    );
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("ValueTree: a collapsed value builds no rows", () => {
  const BIG: Envelope = {
    dataType: "ARRAY",
    response: Array.from({ length: 10_000 }, (_, i) => N(i)),
  };

  it("a collapsed 10,000-item array builds none of its item rows, only its preview", () => {
    vi.mocked(itemScope).mockClear();
    render(<ValueTree env={BIG} />);
    expect(screen.getByRole("button")).toHaveTextContent("[0, 1, 2, 3, 4, …]");
    // The preview asks once; the rows, 10,000 times before the fix.
    expect(vi.mocked(itemScope).mock.calls.length).toBeLessThanOrEqual(2);
    expect(screen.queryByText("0:")).toBeNull();
  });

  it("expanding still shows every item, and collapsing removes them again", async () => {
    render(<ValueTree env={{ dataType: "ARRAY", response: [1, 2, 3, 4, 5, 6, 7].map(N) }} />);
    const row = screen.getByRole("button");
    await userEvent.click(row);
    expect(screen.getByText("6:")).toBeInTheDocument();
    await userEvent.click(row);
    expect(screen.queryByText("6:")).toBeNull();
  });

  it("a scope's item and key scopes are one object each, so memoised rows hold", () => {
    const scope = { hint: { prop: "x" } };
    expect(itemScope(scope)).toBe(itemScope(scope));
    expect(keyScope(scope, "a")).toBe(keyScope(scope, "a"));
    expect(keyScope(scope, "a")).not.toBe(keyScope(scope, "b"));
    expect(itemScope(scope)).not.toBe(itemScope(NO_HINT));
    expect(keyScope({ hint: {}, fields: ["Document"] }, "a").hint).toEqual({
      owners: ["Document"],
      prop: "a",
    });
  });
});
