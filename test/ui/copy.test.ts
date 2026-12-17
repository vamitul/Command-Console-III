// What each value copies as is in copy-text.test.ts; one real clipboard round trip is in
// test/panel/copy.test.ts.
import { describe, expect } from "vite-plus/test";
import { it, target } from "../support/ui";
import type { Panel } from "../support/panel";

declare global {
  interface Window {
    __cc3Copied?: string[];
  }
}

const MENU = "[data-copy-menu]";
const item = (panel: Panel, name: string) =>
  panel.page.locator(MENU).getByRole("menuitem", { name, exact: true });
const items = (panel: Panel) => panel.page.locator(`${MENU} [role=menuitem]`).allInnerTexts();
const newest = (panel: Panel) =>
  panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();

/** Record what the page writes to the clipboard from now on; the real write still happens. */
async function recordCopies(panel: Panel) {
  if (target() === "harness") {
    await panel.page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  await panel.page.evaluate(() => {
    const installed = window.__cc3Copied !== undefined;
    window.__cc3Copied = [];
    if (installed) return;
    const clip = navigator.clipboard;
    const write = clip.writeText.bind(clip);
    clip.writeText = (text: string) => {
      window.__cc3Copied!.push(text);
      return write(text);
    };
  });
}
const copied = (panel: Panel) => panel.page.evaluate(() => window.__cc3Copied ?? []);

/** Dispatch a contextmenu on the first match; true when the page stopped the native menu. */
const nativeMenuStopped = (panel: Panel, selector: string) =>
  panel.page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      el.dispatchEvent(e);
      return e.defaultPrevented;
    });

async function closeMenu(panel: Panel) {
  await panel.page.keyboard.press("Escape");
  await panel.page.locator(MENU).waitFor({ state: "detached" });
}

describe("the copy menu", () => {
  it("a result: right-click, Copy as JSON, the JSON on the clipboard and a Copied toast", async ({
    panel,
  }) => {
    await panel.unhideToasts();
    await recordCopies(panel);
    await panel.run("({a: 1, b: [2, 3]})", { engine: "es" });
    await newest(panel)
      .locator('[data-part="result"] [data-copy]')
      .first()
      .click({ button: "right" });
    expect(await items(panel)).toEqual(["Copy as text", "Copy as JSON"]);
    await item(panel, "Copy as JSON").click();
    await panel.page.locator('[data-toast="copied"]').waitFor();
    expect(await copied(panel)).toEqual(['{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}']);
    await panel.page.locator(MENU).waitFor({ state: "detached" });
    await panel.page.getByTitle("Close", { exact: true }).click();
  });

  it("a log line: right-click beside its parts copies the whole line as text", async ({
    panel,
  }) => {
    await recordCopies(panel);
    await panel.run('console.log("pages:", 2);', { engine: "uxp" });
    // The last log line: with no document open, the panel's init script warns first.
    await newest(panel)
      .locator('[data-part="log"]')
      .last()
      .click({ button: "right", position: { x: 3, y: 3 } });
    expect(await items(panel)).toEqual(["Copy as text", "Copy as JSON"]);
    await item(panel, "Copy as text").click();
    await expect.poll(() => copied(panel)).toEqual(["pages: 2"]);
  });

  it("a part of a log line offers the line too", async ({ panel }) => {
    await panel.run('console.log("pages:", 2);', { engine: "uxp" });
    await newest(panel).locator('[data-part="log"] [data-copy="value"]').first().click({
      button: "right",
    });
    expect(await items(panel)).toEqual([
      "Copy as text",
      "Copy as JSON",
      "Copy log line as text",
      "Copy log line as JSON",
    ]);
    await closeMenu(panel);
  });

  it("Copy selection comes first when output text is selected", async ({ panel }) => {
    await panel.run('"select me"', { engine: "uxp" });
    const result = newest(panel).locator('[data-part="result"] [data-copy]').first();
    await result.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
    await result.click({ button: "right" });
    expect((await items(panel))[0]).toBe("Copy selection");
    await closeMenu(panel);
    await panel.page.evaluate(() => getSelection()!.removeAllRanges());
  });

  it("Shift+F10 on a focused row opens it; Escape closes it", async ({ panel }) => {
    await panel.run("({k: 1})", { engine: "uxp" });
    const row = newest(panel).locator('[data-part="result"] button[data-copy]').first();
    await row.focus();
    await panel.page.keyboard.press("Shift+F10");
    await panel.page.locator(MENU).waitFor();
    await expect
      .poll(() => panel.page.evaluate(() => document.activeElement?.textContent))
      .toBe("Copy as text");
    await closeMenu(panel);
  });

  it("the webview's own menu is stopped on chrome and output, left to text inputs", async ({
    panel,
  }) => {
    await panel.run("1", { engine: "uxp" });
    expect(await nativeMenuStopped(panel, '[data-part="result"]')).toBe(true);
    expect(await nativeMenuStopped(panel, "[title='Switch engine']")).toBe(true);
    expect(await nativeMenuStopped(panel, "nav")).toBe(true);
    expect(await nativeMenuStopped(panel, "nav button")).toBe(true);
    expect(await nativeMenuStopped(panel, ".cm-content")).toBe(false);
    expect(await panel.page.locator(MENU).count()).toBe(0);
  });

  it("the input line of an entry has no copy menu (negative)", async ({ panel }) => {
    await panel.run("2", { engine: "uxp" });
    await newest(panel).locator("pre").first().click({ button: "right" });
    expect(await panel.page.locator(MENU).count()).toBe(0);
  });
});
