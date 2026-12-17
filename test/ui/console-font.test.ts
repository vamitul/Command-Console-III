// In the real panel the font files load from the plugin's own folder. Fira Code has no italic, so
// an italic request gets its upright face. The ligatures switch must change the pixels of `!==` in
// a font that has ligatures, and nothing in Source Code Pro, which has none. The setting is put
// back afterwards.
import { expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

const FACES: Record<string, string[]> = {
  "source-code-pro": ["normal 400", "normal 700", "italic 400", "italic 700"],
  "jetbrains-mono": ["normal 400", "normal 700", "italic 400", "italic 700"],
  "fira-code": ["normal 400", "normal 700"],
};

it("every bundled console face loads", async ({ panel }) => {
  const got = await panel.page.evaluate(async (faces) => {
    const out: Record<string, string[]> = {};
    for (const family of Object.keys(faces)) {
      for (const style of ["normal", "italic"]) {
        for (const weight of ["400", "700"]) {
          const loaded = await document.fonts.load(`${style} ${weight} 14px "${family}"`);
          (out[family] ??= []).push(
            ...loaded
              .filter((f) => f.status === "loaded")
              .map((f) => `${f.style} ${f.weight}`)
              .filter((f) => f === `${style} ${weight}`),
          );
        }
      }
    }
    return out;
  }, FACES);
  for (const family of Object.keys(FACES)) {
    expect(got[family]?.sort(), family).toEqual([...FACES[family]].sort());
  }
});

const family = (panel: Panel, selector: string) =>
  panel.page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        family: cs.fontFamily,
        ligatures: cs.fontVariantLigatures,
        spacing: cs.letterSpacing,
      };
    });

const ZERO = /^(0px|normal)$/;

/** The editor's line as pixels. The caret is hidden, so equal text in an equal style is equal. */
const shot = (panel: Panel) =>
  panel.page.locator(".cm-line").first().screenshot({ caret: "hide", animations: "disabled" });

it("the chosen font reaches the output and the editor; ligatures change only a font that has them", async ({
  panel,
}) => {
  const was = await panel.consoleFont();
  try {
    await panel.setConsoleFont("jetbrains-mono", false);
    await panel.run("'a !== b => c'");
    const entryInput = "[data-entry]:not([data-entry^='sys-']) pre";
    expect((await family(panel, entryInput)).family).toMatch(/^"?jetbrains-mono"?,/);
    // With ligatures off, the text keeps its normal spacing.
    expect(await family(panel, ".cm-content")).toEqual({
      family: expect.stringMatching(/^"?jetbrains-mono"?,/),
      ligatures: "none",
      spacing: "2%",
    });
    expect((await family(panel, entryInput)).spacing).toBe("-1%");
    // The chrome keeps its own font.
    expect((await family(panel, "[aria-pressed]")).family).toMatch(/Adobe Clean/);

    await panel.type("a !== b => c <= d");
    const jbOff = await shot(panel);
    await panel.setConsoleFont("jetbrains-mono", true);
    // With ligatures on, the spacing is 0: Chromium draws none in letter-spaced text.
    expect(await family(panel, ".cm-content")).toMatchObject({
      ligatures: "normal",
      spacing: expect.stringMatching(ZERO),
    });
    expect((await family(panel, entryInput)).spacing).toMatch(ZERO);
    const jbOn = await shot(panel);
    expect(jbOn.equals(jbOff), "JetBrains Mono: ligatures on and off render alike").toBe(false);

    // The switch stays on for Source Code Pro, which has no ligatures to draw.
    await panel.setConsoleFont("source-code-pro", true);
    expect((await family(panel, ".cm-content")).family).toMatch(/^"?source-code-pro"?,/);
    const scpOn = await shot(panel);
    await panel.setConsoleFont("jetbrains-mono", false);
    await panel.setConsoleFont("source-code-pro", false);
    const scpOff = await shot(panel);
    expect(scpOn.equals(scpOff), "Source Code Pro: ligatures changed the pixels").toBe(true);
    expect(scpOff.equals(jbOff), "the font did not change the pixels").toBe(false);
  } finally {
    await panel.type("");
    if (was.font !== "source-code-pro") await panel.setConsoleFont(was.font, was.ligatures);
    else {
      await panel.setConsoleFont("jetbrains-mono", was.ligatures);
      await panel.setConsoleFont("source-code-pro", was.ligatures);
    }
  }
  // Slow: about 15 round trips through the Preferences dialog.
}, 120_000);
