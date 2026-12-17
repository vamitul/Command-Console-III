// The harness serves InDesign 21.6's dictionary with only five classes in full; the real panel uses
// the running InDesign's. The tests name only those five, so both show the same members. Every test
// goes back to the Console tab, which the other files expect.
import { describe, expect } from "vite-plus/test";
import type { Panel } from "../support/panel";
import { it, target } from "../support/ui";

const tab = (panel: Panel, name: "Console" | "Inspector") =>
  panel.page.getByRole("button", { name, exact: true });
const jumpField = (panel: Panel) => panel.page.getByLabel("Go to a class or member");

async function inInspector(panel: Panel, fn: () => Promise<void>) {
  await tab(panel, "Inspector").click();
  try {
    await expect.poll(() => jumpField(panel).isVisible(), { timeout: 15000 }).toBe(true);
    await fn();
  } finally {
    await tab(panel, "Console").click();
  }
}

async function jumpTo(panel: Panel, query: string) {
  const field = jumpField(panel);
  await field.click();
  // Cleared first: filling in the text that is already there raises no input event, so it lists
  // nothing.
  await field.fill("");
  await field.fill(query);
  await panel.page.getByRole("listbox", { name: "Matches" }).waitFor();
  await field.press("Enter");
  await expect.poll(() => field.inputValue()).toBe(query.split(".")[0]);
}

describe("the Inspector tab", () => {
  it("opens on Application, and the Console comes back where it was", async ({ panel }) => {
    // The output must be tall enough to scroll, and with a fresh data folder there is no history.
    await panel.run('for (let i = 0; i < 60; i++) console.log("line " + i)', { engine: "uxp" });
    const entry = await panel.run("6 * 7", { engine: "uxp" });
    expect(entry.result).toContain("42");
    const before = await panel.entryCount();
    const scrollTop = () =>
      panel.page.locator("[data-count]").evaluate((el) => el.parentElement!.scrollTop);
    const top = await scrollTop();
    expect(top).toBeGreaterThan(0);
    const last = panel.page.locator('[data-entry]:not([data-entry^="sys-"])').last();
    await inInspector(panel, async () => {
      expect(await jumpField(panel).inputValue()).toBe("Application");
      expect(await panel.editor.isVisible()).toBe(false);
      // Hidden with display:none, the output would measure nothing and go back to its oldest
      // entries, which would flash when it shows again.
      await panel.page.waitForTimeout(300);
      // textContent: an invisible element has no innerText.
      const result = await last.evaluate(
        (el) => el.querySelector('[data-part="result"]')?.textContent ?? "",
      );
      expect(result).toContain("42");
    });
    expect(await panel.entryCount()).toBe(before);
    expect(await scrollTop()).toBe(top);
    expect((await panel.read(last)).result).toBe("42");
    await panel.run("1 + 1", { engine: "uxp" });
  });

  it("goes to a class and a member, back and forward, and keeps its place across tabs", async ({
    panel,
  }) => {
    await inInspector(panel, async () => {
      await jumpTo(panel, "TextFrame");
      await panel.page.getByText("absoluteFlip", { exact: true }).first().waitFor();
      await jumpTo(panel, "PageItem.move");
      await panel.page.getByRole("button", { name: "Back (Alt+←)" }).click();
      await expect.poll(() => jumpField(panel).inputValue()).toBe("TextFrame");
      await panel.page.getByRole("button", { name: "Forward (Alt+→)" }).click();
      await expect.poll(() => jumpField(panel).inputValue()).toBe("PageItem");
      await tab(panel, "Console").click();
      await tab(panel, "Inspector").click();
      expect(await jumpField(panel).inputValue()).toBe("PageItem");
    });
  });

  it("a section header is a button: Enter and Space fold it, and it shows a focus ring", async ({
    panel,
  }) => {
    await inInspector(panel, async () => {
      const head = panel.page.locator('[data-section="properties"] > button');
      // The ring must be the :focus-visible one. A page that nobody has focused matches neither
      // :focus nor :focus-visible, so the focus is emulated.
      const cdp = await panel.page.context().newCDPSession(panel.page);
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      // Tab away, then Shift+Tab back. A Shift+Tab from the header may leave the page in the real
      // panel, and Tabs counted from the jump field would depend on the recent classes other tests
      // left.
      await head.focus();
      await panel.page.keyboard.press("Tab");
      await panel.page.keyboard.press("Shift+Tab");
      expect(await head.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
      expect(await head.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
      expect(await head.getAttribute("aria-expanded")).toBe("true");
      await panel.page.keyboard.press("Enter");
      await expect.poll(() => head.getAttribute("aria-expanded")).toBe("false");
      await panel.page.keyboard.press("Space");
      await expect.poll(() => head.getAttribute("aria-expanded")).toBe("true");
    });
  });

  it("the page never scrolls sideways at the panel's width", async ({ panel }) => {
    await inInspector(panel, async () => {
      await jumpTo(panel, "TextFrame");
      const overflow = await panel.page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-view="inspector"] *')]
          .filter((el) => getComputedStyle(el).overflowX !== "visible")
          .filter((el) => el.getAttribute("aria-label") !== "Recent classes")
          .some((el) => el.scrollWidth > el.clientWidth + 1),
      );
      expect(overflow).toBe(false);
    });
  });

  it("a class or an enum in a console result opens it in the Inspector", async ({ panel }) => {
    // In 2025 ten enums share CENTER_ALIGN; under its key it reads as Justification.
    const { code, cls } =
      target() === "harness"
        ? {
            code: '[cc3Mock.native("TextFrame"), cc3Mock.enum("Justification.CENTER_ALIGN")]',
            cls: "TextFrame",
          }
        : { code: "({ app: app, justification: Justification.CENTER_ALIGN })", cls: "Application" };
    await panel.run(code, { engine: "es" });
    const entry = panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();
    await entry.locator('[data-part="result"] button').first().click();
    const link = (name: string) => entry.locator(`[data-inspector-link="${name}"]`).first();
    try {
      await link("Justification.CENTER_ALIGN").hover();
      const card = panel.page.locator('[data-part="hover-card"]');
      await card.waitFor();
      expect(await card.locator('[aria-current="true"]').textContent()).toContain("CENTER_ALIGN");
      await panel.page.keyboard.press("Escape");
      await card.waitFor({ state: "detached" });

      await link("Justification.CENTER_ALIGN").click();
      await expect.poll(() => jumpField(panel).isVisible(), { timeout: 15000 }).toBe(true);
      expect(await jumpField(panel).inputValue()).toBe("Justification");
      await tab(panel, "Console").click();
      await link(cls).click();
      await expect.poll(() => jumpField(panel).inputValue()).toBe(cls);
      await panel.page.getByRole("button", { name: "Back (Alt+←)" }).click();
      await expect.poll(() => jumpField(panel).inputValue()).toBe("Justification");
    } finally {
      await tab(panel, "Console").click();
    }
  });

  it("an enum value names the enum it was read as; a guess folds to +N", async ({ panel }) => {
    const { page } = panel;
    const result = () =>
      page.locator("[data-entry]:not([data-entry^='sys-'])").last().locator('[data-part="result"]');
    const more = () => result().locator("[data-enum-more]");
    const guessToast = () => page.locator('[data-toast="enum-guessed"]');
    // Six enums have GRAY and thirty-nine have NONE. The harness's mock makes the value;
    // the real panel reads one from InDesign.
    const { exact, exactPick, key, keyed, named, namedPick, guess } =
      target() === "harness"
        ? {
            exact: "globalThis.app = { userColor: cc3Mock.enum(GRAY) }; app.userColor",
            exactPick: "InCopyUIColors.GRAY",
            key: "userColor",
            keyed: "({ userColor: cc3Mock.enum(GRAY) })",
            named: "globalThis.UIColors = { GRAY: cc3Mock.enum(GRAY) }; UIColors.GRAY",
            namedPick: "UIColors.GRAY",
            // Read from a global, because the mock's own text names every candidate.
            guess: "var uiColor = uiGray; uiColor",
          }
        : {
            exact: "app.textWrapPreferences.textWrapMode",
            exactPick: "TextWrapModes.NONE",
            key: "textWrapMode",
            keyed: "app.textWrapPreferences.properties",
            named: "TextWrapModes.NONE",
            namedPick: "TextWrapModes.NONE",
            guess: "var m = app.textWrapPreferences.textWrapMode; m",
          };
    const GRAY =
      '"EPSColorSpace.GRAY| PDFColorSpace.GRAY| UIColors.GRAY| InCopyUIColors.GRAY| PNGColorSpaceEnum.GRAY| JpegColorSpaceEnum.GRAY"';
    const code = (c: string) => c.replaceAll("GRAY)", `${GRAY})`);
    try {
      expect((await panel.run(code(exact), { engine: "es" })).result).toBe(exactPick);
      expect(await more().count()).toBe(0);
      // With nothing to guess there is no toast. It would come with the result, so there is no
      // wait.
      expect(await guessToast().count()).toBe(0);
      if (target() === "panel") {
        await expect
          .poll(() => result().locator(`[data-inspector-link="${exactPick}"]`).count())
          .toBe(1);
        expect((await panel.run(exact, { engine: "uxp" })).result).toBe(exactPick);
        await panel.setEngine("es");
      }

      expect((await panel.run(code(named), { engine: "es" })).result).toBe(namedPick);
      expect(await more().count()).toBe(0);

      // An object's key says which enum its value belongs to: in X.properties through X's class,
      // elsewhere through the key alone.
      await panel.run(code(keyed), { engine: "es" });
      await result().locator("button").first().click();
      expect(await result().textContent()).toMatch(new RegExp(`${key}:\\s*${exactPick}`));
      expect(await more().count()).toBe(0);

      // A guess is marked as one. The likeliest enum is in italics, and one that the command names
      // (`textWrapMode`, `uiColor`) comes first. `or N others ▾` then opens them all in a card.
      if (target() === "harness")
        await panel.run(code("globalThis.uiGray = cc3Mock.enum(GRAY)"), { engine: "es" });
      await panel.run(code(guess), { engine: "es" });
      await expect.poll(() => more().count()).toBe(1);
      expect(await result().locator("[data-enum-guess]").textContent()).toBe(exactPick);
      expect(await more().textContent()).toMatch(/^or \d+ others? ▾$/);
      const card = page.locator('[data-part="enum-guess"]');
      await more().click();
      await card.waitFor();
      expect(await more().getAttribute("aria-expanded")).toBe("true");
      expect(await card.locator('[aria-current="true"]').textContent()).toContain(exactPick);
      const n = Number(/\d+/.exec((await more().textContent()) ?? "")?.[0]);
      expect(await card.locator("li").count()).toBe(n + 1);
      const box = await card.boundingBox();
      const vh = await page.evaluate(() => window.innerHeight);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(vh);
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "detached" });
      await guessToast().waitFor();
      expect(await guessToast().textContent()).toContain("the console guessed");
      await guessToast().getByTitle("Close").click();
      await guessToast().waitFor({ state: "detached" });
    } finally {
      if (target() === "harness")
        await panel.run(
          "delete globalThis.app; delete globalThis.UIColors; delete globalThis.uiGray",
          {
            engine: "es",
          },
        );
    }
  });

  it("the hover card: the console's size, above its link with an arrow, an accent edge, a readable button", async ({
    panel,
  }) => {
    const { page } = panel;
    const code = target() === "harness" ? 'cc3Mock.native("TextFrame")' : "app";
    const card = page.locator('[data-part="hover-card"]');
    const was = await panel.fontSize();
    const noFade = await page.addStyleTag({ content: "*{transition:none!important}" });
    const theme = await page.evaluate(() => document.body.dataset.theme ?? "");
    try {
      const nameSize: Record<number, number> = {};
      for (const size of [10, 18]) {
        await panel.setFontSize(size);
        await panel.run(code, { engine: "es" });
        const link = page
          .locator("[data-entry]:not([data-entry^='sys-'])")
          .last()
          .locator("[data-inspector-link]")
          .first();
        await link.hover();
        await card.waitFor();
        const m = await page.evaluate(() => {
          const c = document.querySelector<HTMLElement>('[data-part="hover-card"]')!;
          const arrow = c.querySelector<HTMLElement>('[data-part="hover-card-arrow"]')!;
          const name = c.querySelector<HTMLElement>(".font-mono")!;
          const link = document.querySelector<HTMLElement>("[data-inspector-link]:hover")!;
          const r = (el: Element) => el.getBoundingClientRect();
          const probe = document.createElement("div");
          probe.className = "border border-accent-500";
          document.body.append(probe);
          const accent = getComputedStyle(probe).borderTopColor;
          probe.remove();
          return {
            side: c.dataset.side,
            card: r(c).toJSON(),
            arrow: r(arrow).toJSON(),
            link: r(link).toJSON(),
            nameSize: parseFloat(getComputedStyle(name).fontSize),
            nameFont: getComputedStyle(name).fontFamily,
            consoleFont: getComputedStyle(link).fontFamily,
            edge: getComputedStyle(c).borderTopColor,
            accent,
          };
        });
        nameSize[size] = m.nameSize;
        expect(m.nameFont).toBe(m.consoleFont);
        expect(m.side).toBe("above");
        expect(m.card.bottom).toBeLessThanOrEqual(m.link.top);
        expect(m.arrow.top).toBeLessThan(m.link.top);
        expect(m.arrow.bottom).toBeGreaterThan(m.card.bottom);
        const mid = (b: { left: number; right: number }) => (b.left + b.right) / 2;
        expect(Math.abs(mid(m.arrow) - mid(m.link))).toBeLessThanOrEqual(1.5);
        expect(m.edge).toBe(m.accent);
        await page.keyboard.press("Escape");
        await card.waitFor({ state: "detached" });
        await page.mouse.move(0, 0);
      }
      // The card's text follows the console's font size, not the chrome's.
      expect(nameSize[18] / nameSize[10]).toBeCloseTo(1.8, 1);

      // Open in Inspector is white text, which must reach 4.5:1 on its fill in every theme (WCAG
      // AA). The pointer still rests where the last card was opened, so it is moved away first.
      await page.mouse.move(0, 0);
      await page
        .locator("[data-entry]:not([data-entry^='sys-'])")
        .last()
        .locator("[data-inspector-link]")
        .first()
        .hover();
      await card.waitFor();
      for (const t of ["darkest", "dark", "light", "lightest"]) {
        const ratio = await page.evaluate((t) => {
          document.body.dataset.theme = t;
          const b = [
            ...document.querySelectorAll<HTMLElement>('[data-part="hover-card"] button'),
          ].find((el) => el.textContent === "Open in Inspector")!;
          const lum = (css: string) => {
            // Hex tokens compute to rgb(). The code below cannot read any other form.
            if (!css.startsWith("rgb")) throw new Error(`not an rgb colour: ${css}`);
            const [r, g, bl] = css
              .match(/[\d.]+/g)!
              .slice(0, 3)
              .map(Number);
            const ch = (v: number) => {
              const c = v / 255;
              return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            };
            return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(bl);
          };
          const cs = getComputedStyle(b);
          const [hi, lo] = [lum(cs.color), lum(cs.backgroundColor)].sort((x, y) => y - x);
          return (hi + 0.05) / (lo + 0.05);
        }, t);
        expect(ratio, t).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      await page.evaluate((t) => {
        if (t) document.body.dataset.theme = t;
        else delete document.body.dataset.theme;
      }, theme);
      await page.keyboard.press("Escape");
      await noFade.evaluate((el) => (el as Element).remove());
      await panel.setFontSize(was);
    }
  }, 120_000);

  it("Preferences › Inspector applies on OK: members as declared, then A–Z again", async ({
    panel,
  }) => {
    const firstMember = () =>
      panel.page
        .locator('[data-section="properties"] [aria-expanded] > span:first-child')
        .first()
        .textContent();
    const setOrder = (label: "A–Z" | "As declared") =>
      panel.withPreferences(async (p) => {
        await p.getByRole("button", { name: "Inspector" }).click();
        await p.getByLabel("Members", { exact: true }).selectOption({ label });
        await p.getByRole("button", { name: "OK" }).click();
        await panel.waitPreferencesClosed();
      });
    await inInspector(panel, async () => {
      await jumpTo(panel, "TextFrame");
      const az = await firstMember();
      try {
        await setOrder("As declared");
        await expect.poll(firstMember).not.toBe(az);
      } finally {
        await setOrder("A–Z");
      }
      await expect.poll(firstMember).toBe(az);
    });
  });
});

describe("the Inspector's text size", () => {
  const setTextSize = (panel: Panel, px: number) =>
    panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Inspector" }).click();
      await p.getByLabel("Text size", { exact: true }).fill(String(px));
      await p.getByRole("button", { name: "OK" }).click();
      await panel.waitPreferencesClosed();
    });
  const measure = (loc: ReturnType<Panel["page"]["locator"]>) =>
    loc.first().evaluate((el) => ({
      font: parseFloat(getComputedStyle(el).fontSize),
      height: el.getBoundingClientRect().height,
    }));

  it("scales the members and the class list, never the toolbar, strips or fields", async ({
    panel,
  }) => {
    const { page } = panel;
    const at: Record<number, Record<string, { font: number; height: number }>> = {};
    try {
      for (const s of [8, 24]) {
        await setTextSize(panel, s);
        await inInspector(panel, async () => {
          await jumpTo(panel, "TextFrame");
          const sectionButton = page.locator("[aria-current]").first();
          await page.getByTitle("Class list", { exact: true }).click();
          at[s] = {
            jump: await measure(jumpField(panel)),
            toolbar: await measure(jumpField(panel).locator("xpath=ancestor::div[2]")),
            section: await measure(sectionButton),
            classFilter: await measure(page.getByLabel("Filter classes")),
            classRow: await measure(page.getByRole("option")),
          };
          await page.getByTitle("Class list", { exact: true }).click();
          at[s].member = await measure(
            page.locator('[data-section="properties"] [aria-expanded] > span:first-child'),
          );
        });
      }
      for (const part of ["jump", "toolbar", "section", "classFilter"])
        expect(at[24][part], part).toEqual(at[8][part]);
      for (const part of ["member", "classRow"]) {
        expect(at[8][part].font, `${part} at 8`).toBe(8);
        expect(at[24][part].font, `${part} at 24`).toBe(24);
      }
    } finally {
      await setTextSize(panel, 12);
    }
  }, 120_000);
});

describe("the class drawer", () => {
  it("holds its list inside it: the list scrolls, nothing spills or adds a scrollbar", async ({
    panel,
  }) => {
    const { page } = panel;
    await inInspector(panel, async () => {
      await jumpTo(panel, "TextFrame");
      const button = page.getByTitle("Class list", { exact: true });
      await button.click();
      try {
        await page.getByLabel("Filter classes").waitFor();
        const m = await page.evaluate(() => {
          const list = document.querySelector<HTMLElement>('[role="listbox"]:not([aria-label])')!;
          const drawer = list.closest<HTMLElement>(".absolute")!;
          const d = drawer.getBoundingClientRect();
          // No ancestor of the drawer may overflow: that would show needless scrollbars.
          const scrolling: string[] = [];
          for (let el = drawer.parentElement; el; el = el.parentElement)
            if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
              scrolling.push(`${el.tagName}.${el.className.slice(0, 40)}`);
          const inside = [...drawer.querySelectorAll<HTMLElement>("*")].every(
            (el) => el.getBoundingClientRect().bottom <= d.bottom + 1 || list.contains(el),
          );
          return {
            drawerBottom: d.bottom,
            viewport: window.innerHeight,
            listScrolls: list.scrollHeight > list.clientHeight,
            listBottom: list.getBoundingClientRect().bottom,
            inside,
            docScrolls: document.documentElement.scrollHeight > window.innerHeight,
            scrolling,
          };
        });
        expect(m.drawerBottom).toBeLessThanOrEqual(m.viewport);
        expect(m.listScrolls).toBe(true);
        expect(m.listBottom).toBeLessThanOrEqual(m.drawerBottom + 1);
        expect(m.inside).toBe(true);
        expect(m.docScrolls).toBe(false);
        expect(m.scrolling).toEqual([]);
      } finally {
        await button.click();
      }
    });
  });
});
