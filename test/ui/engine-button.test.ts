// Fill and hover use theme tokens, checked statically by theme-tokens.test.ts.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

const THEMES = ["darkest", "dark", "light", "lightest"];

const geometry = (panel: Panel) =>
  panel.engineButton.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const icon = el.querySelector("svg")!.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const content = range.getBoundingClientRect();
    // The declared value, from the stylesheet: the computed one is the browser's own word for it.
    const rules = (list: CSSRuleList): CSSStyleRule[] =>
      [...list].flatMap((r) =>
        r instanceof CSSStyleRule
          ? [r]
          : "cssRules" in r
            ? rules((r as CSSGroupingRule).cssRules)
            : [],
      );
    const declared = [...document.styleSheets]
      .flatMap((s) => rules(s.cssRules))
      .filter((r) => r.selectorText === ".justify-start")
      .map((r) => r.style.justifyContent);
    return {
      width: b.width,
      declared,
      justify: getComputedStyle(el).justifyContent,
      leftGap: icon.left - b.left,
      rightGap: b.right - content.right,
    };
  });
const iconOf = (panel: Panel) => panel.engineButton.locator("svg").getAttribute("data-icon");

// The panel's viewport cannot be resized over CDP (viewportSize() is null), so the width is set on
// <body>: the same layout in both projects (a real panel narrower than `width` just stays
// narrower).
describe.each([280, 420])("at %ipx wide", (width) => {
  it("the engine button is left-aligned in a fixed width", async ({ panel }) => {
    const { page } = panel;
    const engine = await panel.engine();
    const was = await page.evaluate((w) => {
      const prev = document.body.style.width;
      document.body.style.width = `${w}px`;
      return prev;
    }, width);
    try {
      const widths: number[] = [];
      for (const e of ["es", "uxp"] as const) {
        await panel.setEngine(e);
        const g = await geometry(panel);
        widths.push(g.width);
        // Edge 158 reports flex-start as "flow-start": either is start alignment.
        expect(g.declared).toContain("flex-start");
        expect(g.justify).toMatch(/^(flex|flow)-start$/);
        expect(g.leftGap).toBeLessThan(20);
        expect(g.rightGap).toBeGreaterThanOrEqual(g.leftGap);
      }
      expect(widths[0]).toBe(widths[1]);
    } finally {
      await panel.setEngine(engine);
      await page.evaluate((prev) => (document.body.style.width = prev), was);
    }
  });
});

it("each engine has its own icon", async ({ panel }) => {
  const engine = await panel.engine();
  try {
    await panel.setEngine("es");
    const es = await iconOf(panel);
    const esShape = await panel.engineButton.locator("svg").innerHTML();
    await panel.setEngine("uxp");
    const uxp = await iconOf(panel);
    expect(es).toBe("extendscript");
    expect(uxp).toBe("uxp");
    expect(await panel.engineButton.locator("svg").innerHTML()).not.toBe(esShape);
  } finally {
    await panel.setEngine(engine);
  }
});

it("the engine button has its own fill, and a hover state, in every theme", async ({ panel }) => {
  const { page } = panel;
  const original = await page.evaluate(() => document.body.dataset.theme ?? "");
  const noFade = await page.addStyleTag({ content: "*{transition:none!important}" });
  const fill = () => panel.engineButton.evaluate((el) => getComputedStyle(el).backgroundColor);
  try {
    for (const theme of THEMES) {
      await page.evaluate((t) => (document.body.dataset.theme = t), theme);
      await page.mouse.move(0, 0);
      const rest = await fill();
      const bar = await panel.engineButton.evaluate((el) => {
        let p = el.parentElement;
        while (p && getComputedStyle(p).backgroundColor === "rgba(0, 0, 0, 0)") p = p.parentElement;
        return p ? getComputedStyle(p).backgroundColor : "missing";
      });
      expect(rest, `${theme}: differs from the status bar`).not.toBe(bar);
      expect(rest, `${theme}: is painted`).not.toBe("rgba(0, 0, 0, 0)");
      await panel.engineButton.hover();
      await expect.poll(fill, { message: `${theme}: hover` }).not.toBe(rest);
    }
  } finally {
    await noFade.evaluate((el) => (el as Element).remove());
    await page.evaluate((t) => {
      if (t) document.body.dataset.theme = t;
      else delete document.body.dataset.theme;
    }, original);
    await page.mouse.move(0, 0);
  }
});
