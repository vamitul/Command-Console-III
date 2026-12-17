// Load and Save are in test/harness/init-files.test.ts: a real picker is not driven unattended
// (CC3-F54). Nothing is stored: every case cancels.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";

const ES = /ExtendScript init script/;
const UXP = /UXP init script/;

describe("the init editor", () => {
  it("Enter is a newline: the dialog stays open and nothing is stored", async ({ panel }) => {
    const was = await panel.initScript("es");
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "ExtendScript Init" }).click();
      const editor = p.getByLabel(ES);
      await editor.click();
      await editor.press("Control+A");
      await editor.pressSequentially("var a = 1;");
      await editor.press("Enter");
      await editor.pressSequentially("var b = 2;");
      expect(await panel.scriptText(p, "es")).toBe("var a = 1;\nvar b = 2;");
      expect(await panel.preferencesOpen()).toBe(true);
    });
    expect(await panel.initScript("es")).toBe(was);
  });

  it("Format: ExtendScript loses its trailing commas, quoted keys stay", async ({ panel }) => {
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "ExtendScript Init" }).click();
      const editor = p.getByLabel(ES);
      await editor.click();
      await editor.press("Control+A");
      await editor.pressSequentially('var o={"class":1,b:[1,2,],};');
      await p.getByRole("button", { name: "Format" }).click();
      await expect
        .poll(() => panel.scriptText(p, "es"))
        .toBe('var o = { "class": 1, b: [1, 2] };\n');
    });
  });

  it("Format works on UXP code as it is", async ({ panel }) => {
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "UXP Init" }).click();
      const editor = p.getByLabel(UXP);
      await editor.click();
      await editor.press("Control+A");
      await editor.pressSequentially("const f=async(x)=>{await x}");
      await p.getByRole("button", { name: "Format" }).click();
      await expect
        .poll(() => panel.scriptText(p, "uxp"))
        .toBe("const f = async (x) => {\n  await x;\n};\n");
    });
  });

  it("a parse error leaves the text and says why in the button's tooltip (negative)", async ({
    panel,
  }) => {
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "ExtendScript Init" }).click();
      const editor = p.getByLabel(ES);
      await editor.click();
      await editor.press("Control+A");
      await editor.pressSequentially("var = ;");
      const format = p.getByRole("button", { name: "Format" });
      await format.click();
      await expect
        .poll(() => format.getAttribute("title"))
        .toBe("Nothing was formatted: line 1: Unexpected token");
      expect(await panel.scriptText(p, "es")).toBe("var = ;");
    });
  });

  it("Format is one undo step", async ({ panel }) => {
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "ExtendScript Init" }).click();
      const editor = p.getByLabel(ES);
      await editor.click();
      await editor.press("Control+A");
      await editor.pressSequentially("var a={b:1,};");
      await p.getByRole("button", { name: "Format" }).click();
      await expect.poll(() => panel.scriptText(p, "es")).toBe("var a = { b: 1 };\n");
      await editor.press("Control+Z");
      expect(await panel.scriptText(p, "es")).toBe("var a={b:1,};");
    });
  });
});

describe("the init editor fills its page and scrolls inside it", () => {
  it("a 30-line script shows its last line on scroll; the editor is as tall as its page", async ({
    panel,
  }) => {
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "ExtendScript Init" }).click();
      const editor = p.getByLabel(ES);
      await editor.click();
      await editor.press("Control+A");
      for (let i = 1; i <= 30; i++) {
        await editor.pressSequentially(`var line${i} = ${i};`);
        if (i < 30) await editor.press("Enter");
      }
      const box = p.locator("[data-init-editor]");
      const page = p.locator("[data-page]");
      const [b, pg] = await Promise.all([box.boundingBox(), page.boundingBox()]);
      // Not the console input's 9em cap: well over 7 lines, and the page's height less its toolbar.
      expect(b!.height).toBeGreaterThan(pg!.height * 0.8);
      expect(b!.height).toBeLessThanOrEqual(pg!.height);
      const scroller = p.locator("[data-init-editor] .cm-scroller");
      const dims = await scroller.evaluate((el) => ({
        client: el.clientHeight,
        scroll: el.scrollHeight,
        overflowY: getComputedStyle(el).overflowY,
        maxHeight: getComputedStyle(el).maxHeight,
      }));
      expect(dims.maxHeight).toBe("none");
      expect(dims.overflowY).toBe("auto");
      // 30 lines do not fit: it scrolls inside the editor, the page itself does not grow.
      expect(dims.scroll).toBeGreaterThan(dims.client);
      expect(dims.client).toBeGreaterThan(200);
      await editor.press("Control+End");
      await expect.poll(() => p.getByText("var line30 = 30;").isVisible()).toBe(true);
      expect(await panel.scriptText(p, "es")).toContain("var line30 = 30;");
    });
  });

  it("the console input keeps its own cap (negative)", async ({ panel }) => {
    const max = await panel.page
      .locator(".cm-scroller")
      .first()
      .evaluate((el) => getComputedStyle(el).maxHeight);
    expect(max).not.toBe("none");
  });
});

describe("the number fields use the widget fill", () => {
  it("their background is widget-background-600, not a darker private one", async ({ panel }) => {
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "General" }).click();
      const field = p.getByLabel("Font size", { exact: true }).locator("xpath=ancestor::span[1]");
      const [bg, token] = await Promise.all([
        field.evaluate((el) => getComputedStyle(el).backgroundColor),
        field.evaluate((el) => {
          const probe = document.createElement("div");
          probe.style.backgroundColor = "var(--color-widget-background-600)";
          document.body.appendChild(probe);
          const c = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return c;
        }),
      ]);
      expect(bg).toBe(token);
    });
  });
});
