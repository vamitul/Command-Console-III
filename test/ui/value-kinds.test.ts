// Goes through the real bridge and its guard (types/guards.ts), not as "(malformed value)":
// ValueTree's own tests never cross the bridge.
import { describe, expect } from "vite-plus/test";
import { it, target } from "../support/ui";
import type { Engine, Panel } from "../support/panel";

const CASES: Record<"harness" | "panel", Record<Engine, { code: string; shows: string[] }>> = {
  harness: {
    es: {
      code: "[new Map([[1, 2]]), new Set([3]), NaN, 12n, Symbol('s')]",
      shows: ["Map(1)", "Set(1)", "NaN", "12n", "Symbol(s)"],
    },
    uxp: {
      code: "[new Map([[1, 2]]), new Set([3]), -Infinity]",
      shows: ["Map(1)", "Set(1)", "-Infinity"],
    },
  },
  panel: {
    es: {
      // ES3, and nothing that touches a document.
      code: "[new Map([[1, 2]]), File('~/cc3-none.txt'), new UnitValue(1, 'mm'), new Socket(), app.reflect.find('name'), NaN]",
      shows: ["Map(1)", "File", "1 mm", "Socket", "name", "NaN"],
    },
    uxp: {
      code: "return [new Map([[1, 2]]), new Set([3]), 12n, Symbol('s'), -Infinity];",
      shows: ["Map(1)", "Set(1)", "12n", "Symbol(s)", "-Infinity"],
    },
  },
};

async function expandTop(panel: Panel) {
  const entry = panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();
  await entry.locator('[data-part="result"] button').first().click();
  return panel.read(entry);
}

describe.each(["es", "uxp"] as const)("%s", (engine) => {
  it("the new value kinds render, none as a malformed value", async ({ panel }) => {
    const { code, shows } = CASES[target()][engine];
    const ran = await panel.run(code, { engine });
    expect(ran.state, ran.error ?? "").toBe("ok");
    const shown = await expandTop(panel);
    expect(shown.result).not.toMatch(/malformed value/);
    for (const text of shows) expect(shown.result).toContain(text);
  });
});
