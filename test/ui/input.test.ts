import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";

it("Run is disabled with empty input", async ({ panel }) => {
  await panel.type("");
  expect(await panel.runButton.isDisabled()).toBe(true);
});

describe.each(["es", "uxp"] as const)("%s", (engine) => {
  it("Enter runs", async ({ panel }) => {
    expect(await panel.run("40 + 2", { engine, via: "enter" })).toMatchObject({
      state: "ok",
      result: "42",
    });
  });
});

it("ArrowUp recalls the last input", async ({ panel }) => {
  await panel.run("'recall me'", { engine: "es" });
  await panel.type("");
  await panel.editor.press("ArrowUp");
  expect((await panel.editor.innerText()).trim()).toBe("'recall me'");
});

// Over CDP the keys reach the page directly. Whether InDesign eats one first is checked
// by hand.
it("Shift+Enter inserts a new line and runs nothing; Enter then runs both lines", async ({
  panel,
}) => {
  const before = await panel.entryCount();
  await panel.type("");
  await panel.editor.click();
  await panel.page.keyboard.type("1 + 1");
  await panel.page.keyboard.press("Shift+Enter");
  await panel.page.keyboard.type("40 + 2");
  expect(await panel.editor.locator(".cm-line").allInnerTexts()).toEqual(["1 + 1", "40 + 2"]);
  expect(await panel.entryCount()).toBe(before);
  await panel.setEngine("es");
  await panel.editor.press("Enter");
  const entry = panel.page.locator(`[data-entry="${await panel.newEntry(before)}"]`);
  await expect.poll(() => entry.getAttribute("data-state")).not.toBe("running");
  expect(await panel.read(entry)).toMatchObject({ state: "ok", result: "42" });
});

it("Ctrl+Enter does not run (no chord runs; Enter and the Run key do)", async ({ panel }) => {
  const before = await panel.entryCount();
  await panel.type("40 + 2");
  await panel.editor.click();
  await panel.page.keyboard.press("Control+Enter");
  await panel.page.waitForTimeout(300);
  expect(await panel.entryCount()).toBe(before);
  await panel.type("");
});

it.for(["", "   ", "\n\n"])("Enter on blank input %j runs nothing", async (blank, { panel }) => {
  const before = await panel.entryCount();
  await panel.type(blank);
  expect(await panel.runButton.isDisabled()).toBe(true);
  await panel.editor.press("Enter");
  await panel.page.waitForTimeout(300);
  expect(await panel.entryCount()).toBe(before);
});

it("ArrowUp and ArrowDown walk the history; past the newest is an empty input", async ({
  panel,
}) => {
  const tag = Date.now();
  await panel.run(`'walk-a-${tag}'`, { engine: "es" });
  await panel.run(`'walk-b-${tag}'`, { engine: "es" });
  const text = async () => (await panel.editor.innerText()).trim();
  await panel.type("");
  await panel.editor.press("ArrowUp");
  expect(await text()).toBe(`'walk-b-${tag}'`);
  await panel.editor.press("ArrowUp");
  expect(await text()).toBe(`'walk-a-${tag}'`);
  await panel.editor.press("ArrowDown");
  expect(await text()).toBe(`'walk-b-${tag}'`);
  await panel.editor.press("ArrowDown");
  expect(await text()).toBe("");
});

it("ArrowUp below the first line moves the cursor and recalls nothing", async ({ panel }) => {
  await panel.run("'not recalled'", { engine: "es" });
  await panel.type("line1\nline2");
  await panel.editor.click();
  await panel.page.keyboard.press("Control+End");
  await panel.editor.press("ArrowUp");
  expect(await panel.editor.locator(".cm-line").allInnerTexts()).toEqual(["line1", "line2"]);
  await panel.type("");
});

// Only a click in the status bar switches the engine: there is no shortcut.
describe("the engine switch", () => {
  it("is switched by the status-bar click, and back", async ({ panel }) => {
    const was = await panel.engine();
    const other = was === "es" ? "uxp" : "es";
    try {
      await panel.engineButton.click();
      await expect.poll(() => panel.engine()).toBe(other);
      await panel.engineButton.click();
      await expect.poll(() => panel.engine()).toBe(was);
    } finally {
      await panel.setEngine(was);
    }
  });

  it("has no chord: Ctrl+E is inert, with the editor focused or not", async ({ panel }) => {
    const was = await panel.engine();
    try {
      await panel.type("");
      await panel.editor.click();
      await panel.page.keyboard.press("Control+e");
      await panel.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await panel.page.keyboard.press("Control+e");
      await panel.page.waitForTimeout(200);
      expect(await panel.engine()).toBe(was);
    } finally {
      await panel.type("");
      await panel.setEngine(was);
    }
  });

  it("names no chord in its tooltip", async ({ panel }) => {
    expect(await panel.engineButton.getAttribute("title")).not.toMatch(/ctrl/i);
  });

  it.for(["Control+Shift+e", "Alt+e", "e"])("%s does not switch it", async (chord, { panel }) => {
    const was = await panel.engine();
    try {
      await panel.type("");
      await panel.editor.click();
      await panel.page.keyboard.press(chord);
      await panel.page.waitForTimeout(200);
      expect(await panel.engine()).toBe(was);
    } finally {
      await panel.type("");
      await panel.setEngine(was);
    }
  });
});

// Typed key by key, as a user would.
describe("the editor", () => {
  it("colours code as One Monokai does, by structure, with the theme's tokens", async ({
    panel,
  }) => {
    await panel.type(
      'app.activeDocument.pages.everyItem(); doc.name; if (x) { const s = ["str", 1]; } // note',
    );
    const got = await panel.page.evaluate(() => {
      const content = document.querySelector(".cm-content")!;
      // The innermost element around a piece of text, whose colour is the one shown. Plain text has
      // no span and runs on into what follows (`name; `), so `prefix` matches only its start.
      const at = (text: string, prefix = false) => {
        const walk = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const s = n.textContent ?? "";
          if (prefix ? s.startsWith(text) : s === text) return getComputedStyle(n.parentElement!);
        }
        return null;
      };
      const token = (name: string) => {
        const probe = document.createElement("span");
        probe.style.color = `var(--color-syntax-${name})`;
        content.appendChild(probe);
        const c = getComputedStyle(probe).color;
        probe.remove();
        return c;
      };
      const tokens = Object.fromEntries(
        ["text", "object", "function", "keyword", "constant", "string", "number", "comment"].map(
          (t) => [t, token(t)],
        ),
      );
      const colour = (text: string, prefix = false) => at(text, prefix)?.color;
      return {
        tokens,
        app: colour("app"),
        activeDocument: colour("activeDocument"),
        pages: colour("pages"),
        everyItem: colour("everyItem"),
        dot: colour("."),
        name: colour("name", true),
        paren: colour("("),
        brace: colour("{"),
        square: colour("["),
        if: colour("if"),
        const: colour("const"),
        str: colour('"str"'),
        one: colour("1"),
        comment: colour("// note"),
        commentStyle: at("// note")?.fontStyle,
      };
    });
    await panel.type("");
    const t = got.tokens;
    expect(got.app).toBe(t.object);
    expect(got.activeDocument).toBe(t.object);
    expect(got.pages).toBe(t.object);
    expect(got.everyItem).toBe(t.function);
    expect(got.if).toBe(t.keyword);
    expect(got.const).toBe(t.constant);
    expect(got.str).toBe(t.string);
    expect(got.one).toBe(t.number);
    expect(got.comment).toBe(t.comment);
    expect(got.commentStyle).toBe("italic");
    // The end of a chain and the member dot stay plain. Brackets get the colour of their depth.
    expect(got.name).toBe(t.text);
    expect(got.dot).toBe(t.text);
    expect(got.name).not.toBe(t.object);
    expect(got.paren).not.toBe(t.text);
    expect(got.brace).toBe(got.paren); // both at depth 0
    expect(got.square).not.toBe(got.brace); // one level in
  });

  it("closes brackets and indents a new line inside a block", async ({ panel }) => {
    await panel.type("");
    await panel.editor.click();
    await panel.page.keyboard.type("if (x) {");
    expect(await panel.editor.locator(".cm-line").allInnerTexts()).toEqual(["if (x) {}"]);
    await panel.page.keyboard.press("Shift+Enter");
    const lines = await panel.editor.locator(".cm-line").allInnerTexts();
    await panel.type("");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("if (x) {");
    expect(lines[1]).toMatch(/^\s+$/);
    expect(lines[2]).toBe("}");
  });
});
