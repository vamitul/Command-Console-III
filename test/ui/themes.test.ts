// Each `data-theme` must change the colours on the page, not only the attribute. That
// every theme defines every token is checked in webview-ui/src/theme-tokens.test.ts. The
// theme is set on <body> and put back, so InDesign's own preference is never touched.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";

const THEMES = ["darkest", "dark", "light", "lightest"] as const;

type Sample = { body: string; statusBar: string; run: string; runText: string };

describe("themes", () => {
  it("each of the four themes renders its own colours", async ({ panel }) => {
    const { page } = panel;
    const original = await page.evaluate(() => document.body.dataset.theme ?? "");
    const samples: Record<string, Sample> = {};
    // Colours read during a transition would still be the previous theme's.
    const noFade = await page.addStyleTag({ content: "*{transition:none!important}" });
    try {
      for (const theme of THEMES) {
        samples[theme] = await page.evaluate((t) => {
          document.body.dataset.theme = t;
          const css = (el: Element | null, prop: "backgroundColor" | "color") =>
            el ? getComputedStyle(el)[prop] : "missing";
          const run = document.querySelector('[title="Enter runs · Shift+Enter new line"]');
          const engine = document.querySelector('[title="Switch engine"]');
          let bar = engine?.parentElement ?? null;
          while (bar && getComputedStyle(bar).backgroundColor === "rgba(0, 0, 0, 0)")
            bar = bar.parentElement;
          return {
            body: css(document.body, "backgroundColor"),
            statusBar: css(bar, "backgroundColor"),
            run: css(run, "backgroundColor"),
            runText: css(run, "color"),
          };
        }, theme);
      }
    } finally {
      await noFade.evaluate((el) => (el as Element).remove());
      await page.evaluate((t) => {
        if (t) document.body.dataset.theme = t;
        else delete document.body.dataset.theme;
      }, original);
    }

    // The panel and the chrome have their own colours in every theme.
    for (const key of ["body", "statusBar"] as const) {
      expect(new Set(THEMES.map((t) => samples[t][key])).size, key).toBe(4);
    }
    // In a light theme the chrome must not fall back to a dark theme's value.
    for (const light of ["light", "lightest"] as const) {
      for (const dark of ["darkest", "dark"] as const) {
        expect(samples[light].statusBar).not.toBe(samples[dark].statusBar);
      }
    }
    // Each theme has its own accent fill. The text on it must be the token's white: a class that
    // compiled to nothing would inherit another colour.
    expect(new Set(THEMES.map((t) => samples[t].run)).size, "run").toBe(4);
    for (const t of THEMES) expect(samples[t].runText, t).toBe("rgb(255, 255, 255)");
  });
});
