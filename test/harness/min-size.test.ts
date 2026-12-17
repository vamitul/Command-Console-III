// Harness only. Each toolbar control takes a click (an actionability check,
// nothing is pressed). Below the floor the status bar wraps its labels: why the minimum is not
// smaller.
import { describe, expect } from "vite-plus/test";
import manifest from "../../src/manifest";
import type { Panel } from "../support/panel";
import { it } from "../support/ui";

const entry = manifest.entrypoints.find((e) => e.type === "panel") as {
  minimumSize: { width: number; height: number };
};
const MIN = entry.minimumSize;
const tab = (panel: Panel, name: "Console" | "Inspector") =>
  panel.page.getByRole("button", { name, exact: true });

const problems = () => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const label = (e: Element) =>
    (e.getAttribute("title") || e.getAttribute("aria-label") || e.textContent || "?")
      .trim()
      .slice(0, 24);
  // The mock host's own dev bar is not the panel's.
  const dev = /darkest|fixtures|dictionary$|mock host/;
  const els = [...document.querySelectorAll("button, input, [role=button], .cm-editor")].filter(
    (e) => {
      const r = e.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0) || e.closest("[inert]")) return false;
      if (dev.test(e.getAttribute("title") || e.textContent || "")) return false;
      // A control inside a scrolling list scrolls into view: only the fixed chrome is checked.
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
        const o = getComputedStyle(p);
        if (/(auto|scroll)/.test(o.overflowX + o.overflowY)) return false;
      }
      return true;
    },
  );
  const out: string[] = [];
  for (const e of els) {
    const r = e.getBoundingClientRect();
    if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1)
      out.push("outside: " + label(e));
  }
  for (let i = 0; i < els.length; i++) {
    for (let j = i + 1; j < els.length; j++) {
      if (els[i].contains(els[j]) || els[j].contains(els[i])) continue;
      const a = els[i].getBoundingClientRect();
      const b = els[j].getBoundingClientRect();
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 1 && oy > 1) out.push("overlap: " + label(els[i]) + " / " + label(els[j]));
    }
  }
  const de = document.documentElement;
  if (de.scrollWidth > vw || document.body.scrollWidth > vw) out.push("scrolls sideways");
  if (de.scrollHeight > vh) out.push("scrolls down");
  return { out, count: els.length };
};

/** The mock host's own dev bar (theme switcher, fixtures) floats over the panel's top-right corner; the real panel has none. */
const hideDevBar = (panel: Panel) =>
  panel.page.evaluate(() => {
    for (const e of document.querySelectorAll<HTMLElement>("body *")) {
      if (getComputedStyle(e).position === "fixed" && /mock host/.test(e.textContent ?? "")) {
        e.style.display = "none";
      }
    }
  });

describe("the panel at its minimum size", () => {
  it("the manifest's minimum is smaller than the old 850 x 650", () => {
    expect(MIN.width).toBeLessThan(850);
    expect(MIN.height).toBeLessThan(650);
  });

  it("the Console fits: every control inside, none over another, no sideways scroll", async ({
    panel,
  }) => {
    await panel.page.setViewportSize(MIN);
    await hideDevBar(panel);
    const got = await panel.page.evaluate(problems);
    expect(got.out).toEqual([]);
    expect(got.count).toBeGreaterThan(10); // the check saw the chrome
    const controls = [
      "Show only ExtendScript",
      "Show only UXP entries",
      "Show both engines",
      "Clear all output",
      "Preferences",
      "Switch engine",
      "Console font size",
      "Clear the input",
    ];
    for (const title of controls) {
      const c = panel.page
        .locator("[title^='" + title + "']")
        .filter({ visible: true })
        .first();
      await c.click({ trial: true });
    }
    // Run is disabled until there is input, so only its place is checked (problems() has it).
    expect(await panel.runButton.isVisible()).toBe(true);
    await panel.editor.click({ trial: true });
  });

  it("the Console's status bar keeps its labels on one line", async ({ panel }) => {
    await panel.page.setViewportSize(MIN);
    const heights = await panel.page.evaluate(() =>
      ["Switch engine", "Babel transpile", "Default per-operation", "Console font size"].map(
        (t) => {
          const el = document.querySelector("[title^='" + t + "']");
          return el ? el.getBoundingClientRect().height : -1;
        },
      ),
    );
    for (const h of heights) expect(h).toBeGreaterThan(0);
    for (const h of heights) expect(h).toBeLessThan(30);
  });

  it("the Inspector fits: every control inside, none over another, no sideways scroll", async ({
    panel,
  }) => {
    await panel.page.setViewportSize(MIN);
    await tab(panel, "Inspector").click();
    await hideDevBar(panel);
    try {
      await panel.page.getByLabel("Go to a class or member").waitFor();
      await panel.page.getByRole("button", { name: "Methods" }).first().waitFor();
      const got = await panel.page.evaluate(problems);
      expect(got.out).toEqual([]);
      expect(got.count).toBeGreaterThan(5);
      await panel.page.getByLabel("Go to a class or member").click({ trial: true });
      await panel.page.getByRole("button", { name: "Methods" }).first().click({ trial: true });
      await panel.page
        .getByTitle("Preferences", { exact: true })
        .filter({ visible: true })
        .click({ trial: true });
    } finally {
      await tab(panel, "Console").click();
    }
  });

  it("well below the minimum the status bar wraps its labels (the floor has a reason)", async ({
    panel,
  }) => {
    await panel.page.setViewportSize({ width: 450, height: MIN.height });
    const box = await panel.page
      .locator("[title^='Clear the input']")
      .filter({ visible: true })
      .first()
      .boundingBox();
    const wrapped = box?.height ?? 0;
    expect(wrapped).toBeGreaterThan(30);
    await panel.page.setViewportSize(MIN);
  });
});
