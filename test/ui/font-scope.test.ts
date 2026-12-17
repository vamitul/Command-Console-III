// The size applies to the input and the output, never to the chrome. It is put back afterwards.
import { expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";
import { provided } from "../support/provided";

const trigger = (panel: Panel) => panel.page.getByTitle("Console font size", { exact: true });
const size = (panel: Panel) => panel.fontSize();
const setSize = (panel: Panel, want: number) => panel.setFontSize(want);

const measure = (loc: ReturnType<Panel["page"]["locator"]>) =>
  loc.first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      font: parseFloat(cs.fontSize),
      height: el.getBoundingClientRect().height,
      padLeft: parseFloat(cs.paddingLeft),
    };
  });

// Slow: the size moves one click at a time, about 50 clicks in all.
it("font size scales the input and output, not the chrome", async ({ panel }) => {
  const { page } = panel;
  const was = await size(panel);
  // The chrome is measured at the top bar, the status bar and the font popover's step button.
  const topBar = page.locator("[aria-pressed]").first().locator("..");
  const statusBar = panel.engineButton.locator("..");
  try {
    const at: Record<
      number,
      Record<string, ReturnType<typeof measure> extends Promise<infer T> ? T : never>
    > = {};
    for (const s of [8, 14, 24]) {
      await setSize(panel, s);
      // A fresh entry for each size: the output is windowed, so a size change can unmount older
      // ones.
      await panel.run("[1, 2]");
      const entry = page.locator("[data-entry]:not([data-entry^='sys-'])").last();
      const row = entry.locator('[data-part="result"] button').first();
      await trigger(panel).click();
      const popover = await measure(page.getByTitle("Increase", { exact: true }));
      await trigger(panel).click();
      at[s] = {
        topBar: await measure(topBar),
        statusBar: await measure(statusBar),
        popover,
        entry: await measure(entry),
        input: await measure(entry.locator("pre").first()),
        row: await measure(row),
        editor: await measure(page.locator(".cm-content")),
      };
    }
    for (const part of ["topBar", "statusBar", "popover"]) {
      for (const s of [8, 24]) {
        expect(at[s][part].font, `${part} font at ${s}`).toBe(at[14][part].font);
        expect(at[s][part].height, `${part} height at ${s}`).toBe(at[14][part].height);
      }
    }
    for (const part of ["input", "row", "editor"]) {
      for (const s of [8, 14, 24]) expect(at[s][part].font, `${part} at ${s}`).toBe(s);
    }
    // The padding scales with the size: three times the size, three times the padding.
    expect(at[24].entry.padLeft / at[8].entry.padLeft).toBeCloseTo(3, 1);
  } finally {
    await setSize(panel, was);
  }
}, 120_000);

const STEPS = ["2xs", "xs", "sm", "base"] as const;
const SPACINGS = ["xs", "sm", "md", "lg", "xl"] as const;

async function geometry(panel: Panel) {
  const { page } = panel;
  await panel.run("[1, 2]");
  const ok = page.locator("[data-entry]:not([data-entry^='sys-'])").last();
  const own = await ok.evaluate((el) => {
    const px = (v: string) => parseFloat(v);
    const badge = el.querySelector<HTMLElement>('[title^="Ran in"]')!;
    const cs = getComputedStyle(badge);
    return {
      entryHeight: el.getBoundingClientRect().height,
      badgePadLeft: px(cs.paddingLeft),
      badgeHeight: badge.getBoundingClientRect().height,
    };
  });
  await panel.run("nonexistentVariable_o46");
  const bad = page.locator("[data-entry]:not([data-entry^='sys-'])").last();
  const indent = await bad.evaluate((el) =>
    parseFloat(getComputedStyle(el.querySelector('[data-part="error"]')!).marginLeft),
  );
  const probes = await page.locator("[data-count]").evaluate(
    (el, [steps, spacings]) => {
      const root = el.closest(".console-scale") ?? el.parentElement!;
      const out: Record<string, number> = {};
      for (const st of steps) {
        const p = document.createElement("span");
        p.style.cssText =
          `font-size:var(--text-${st});line-height:var(--text-${st}--line-height);` +
          "position:absolute;visibility:hidden";
        p.textContent = "x";
        root.appendChild(p);
        out[`text-${st}`] = parseFloat(getComputedStyle(p).fontSize);
        out[`lh-${st}`] = parseFloat(getComputedStyle(p).lineHeight);
        p.remove();
      }
      for (const sp of spacings) {
        const p = document.createElement("div");
        p.style.cssText = `padding-left:var(--spacing-gui-${sp});position:absolute;visibility:hidden`;
        root.appendChild(p);
        out[`gui-${sp}`] = parseFloat(getComputedStyle(p).paddingLeft);
        p.remove();
      }
      return out;
    },
    [STEPS, SPACINGS] as const,
  );
  return { ...own, indent, ...probes };
}

// The spacing at 14px. It is set in em, which follows the element's own font size, so small text
// must not shrink its spacing or line height, and nested steps must not compound.
const MASTER_AT_14 = {
  badgePadLeft: 4,
  indent: 20,
  "text-2xs": 10,
  "lh-2xs": 12,
  "text-xs": 11,
  "lh-xs": 14,
  "text-sm": 12,
  "lh-sm": 16,
  "text-base": 13,
  "lh-base": 18,
  "gui-xs": 2,
  "gui-sm": 4,
  "gui-md": 6,
  "gui-lg": 8,
  "gui-xl": 12,
};

it("at 14px the output's geometry is master's, and at 24px it is 24/14 of it", async ({
  panel,
}) => {
  const was = await size(panel);
  try {
    await setSize(panel, 14);
    const at14 = await geometry(panel);
    for (const [k, v] of Object.entries(MASTER_AT_14)) {
      expect(at14[k as keyof typeof at14], `${k} at 14 is master's`).toBeCloseTo(v, 0);
    }
    await setSize(panel, 24);
    const at24 = await geometry(panel);
    for (const [k, v] of Object.entries(MASTER_AT_14)) {
      expect(at24[k as keyof typeof at24], `${k} at 24`).toBeGreaterThanOrEqual((v * 24) / 14 - 1);
      expect(at24[k as keyof typeof at24], `${k} at 24`).toBeLessThanOrEqual((v * 24) / 14 + 1);
    }
    // The real engine's result may differ and may wrap, so the height is checked only in the
    // harness.
    if (provided("target").kind !== "panel") {
      expect(at14.entryHeight).toBeCloseTo(63, 0);
      expect(Math.abs(at24.entryHeight - (at14.entryHeight * 24) / 14)).toBeLessThan(4);
    }
  } finally {
    await setSize(panel, was);
  }
}, 120_000);
