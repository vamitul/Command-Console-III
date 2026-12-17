// The text's centre is its label's box (the font's ascent to descent); the chevron's is its SVG
// box, which turns about its own centre when open. A ▶ glyph sits low on the baseline.
import { expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

// Source Code Pro last: its ligatures switch is disabled, so it keeps the false set before it.
const FONTS = ["jetbrains-mono", "fira-code", "source-code-pro"] as const;

/** How far the chevron's centre sits below the label's, in px, for the last result's opener. */
async function offset(panel: Panel) {
  const opener = panel.page.locator('[data-part="result"]').last().getByRole("button").first();
  return opener.evaluate((button) => {
    const mid = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    };
    const chevron = button.querySelector("[data-opener]");
    const label = button.querySelector("svg ~ span");
    if (!chevron || !label) throw new Error("no chevron or label in the opener");
    return mid(chevron) - mid(label);
  });
}

async function check(panel: Panel, what: string) {
  await panel.run("({ pages: 1 })");
  expect(Math.abs(await offset(panel)), `${what}, closed`).toBeLessThanOrEqual(1);
  const opener = panel.page.locator('[data-part="result"]').last().getByRole("button").first();
  await opener.click();
  await panel.page.waitForTimeout(250);
  expect(Math.abs(await offset(panel)), `${what}, open`).toBeLessThanOrEqual(1);
}

it("a tree opener's chevron sits on its row's centre, closed and open, every font", async ({
  panel,
}) => {
  const was = await panel.consoleFont();
  const size = await panel.fontSize();
  try {
    for (const font of FONTS) {
      await panel.setConsoleFont(font, false);
      await check(panel, font);
    }
    await panel.setFontSize(24);
    await check(panel, "fira-code at 24px");
  } finally {
    await panel.setFontSize(size);
    // Source Code Pro's switch is disabled: reach its saved value through a font that has one.
    await panel.setConsoleFont("jetbrains-mono", was.ligatures);
    if (was.font !== "jetbrains-mono") await panel.setConsoleFont(was.font, was.ligatures);
  }
}, 120_000);
