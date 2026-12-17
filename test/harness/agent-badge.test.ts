// Harness only: the agent badge at the panel's minimum width. The mock host
// serves real agent entries, one sandboxed with a very long client name; the page is 850 CSS px
// wide.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import { DEFAULT_SETTINGS } from "../../types/guards";
import type { ConsoleEntry, ConsoleState } from "../../types/messages";

const STORAGE_KEY = "cc3-mock-state"; // webview-ui/src/dev/mock-host.ts
const LONG = "a-very-long-client-name-".repeat(3).slice(0, 64); // MAX_CLIENT_LENGTH

function agentEntry(id: string, client: string, sandbox: boolean, withOrigin = true): ConsoleEntry {
  return {
    requestId: id,
    engine: "uxp",
    input: `1 + ${id.length}`,
    timestamp: 1,
    ...(withOrigin ? { origin: { kind: "agent", client, ...(sandbox ? { sandbox } : {}) } } : {}),
    result: {
      requestId: id,
      engine: "uxp",
      ok: true,
      result: { dataType: "NUMBER", response: 2 },
      logs: [],
      durationMs: 1,
    },
  } as ConsoleEntry;
}

function state(entries: ConsoleEntry[]): ConsoleState {
  return {
    entries,
    inputHistory: [],
    settings: {
      ...DEFAULT_SETTINGS,
      engine: "uxp",
      fontSize: 14,
      initScripts: { uxp: "", extendscript: "" },
      undoPerCommand: false,
      transpileBypass: false,
      displayFilter: "all",
      maxEntries: 100,
      maxHistory: 100,
      maxDepth: 4,
    },
  };
}

describe("the agent badge at 850 px", () => {
  it("a sandboxed run with a very long client name truncates the name, keeps both icons", async ({
    panel,
  }) => {
    const { page } = panel;
    await page.setViewportSize({ width: 850, height: 720 });
    const entries = [
      agentEntry("boxed", LONG, true),
      agentEntry("plain", "claude-code", false),
      agentEntry("mine", "x", false, false),
    ];
    await page.evaluate(([key, json]) => localStorage.setItem(key, json), [
      STORAGE_KEY,
      JSON.stringify(state(entries)),
    ] as const);
    await page.reload();
    await panel.editor.waitFor();
    await expect.poll(() => panel.entryCount(), { timeout: 10000 }).toBe(3);

    const boxed = await page.locator("[data-entry=boxed]").evaluate((row) => {
      const badge = row.querySelector("[data-origin=agent]") as HTMLElement;
      const name = badge.querySelector("[data-part=client]") as HTMLElement;
      const agent = badge.querySelector("[aria-label=agent]") as SVGElement;
      const box = badge.querySelector("[data-part=sandbox]") as SVGElement;
      const b = badge.getBoundingClientRect();
      const r = (el: Element) => el.getBoundingClientRect();
      const line = badge.parentElement!.getBoundingClientRect();
      return {
        truncated: name.scrollWidth > name.clientWidth,
        agentIn: r(agent).left >= b.left - 1 && r(agent).right <= b.right + 1,
        boxIn: r(box).left >= b.left - 1 && r(box).right <= b.right + 1,
        boxWidth: r(box).width,
        agentWidth: r(agent).width,
        badgeInRow: b.left >= line.left - 1 && b.right <= line.right + 1,
        order: r(agent).right <= r(name).left + 1 && r(name).right <= r(box).left + 1,
      };
    });
    expect(boxed.truncated).toBe(true);
    expect(boxed.agentIn).toBe(true);
    expect(boxed.boxIn).toBe(true);
    expect(boxed.badgeInRow).toBe(true);
    expect(boxed.order).toBe(true);
    expect(boxed.boxWidth).toBeGreaterThan(8);
    expect(boxed.agentWidth).toBeGreaterThan(8);

    expect(await page.locator("[data-entry=plain] [data-part=sandbox]").count()).toBe(0);
    expect(await page.locator("[data-entry=plain] [data-origin=agent]").count()).toBe(1);
    expect(await page.locator("[data-entry=mine] [data-origin]").count()).toBe(0);
  });
});
