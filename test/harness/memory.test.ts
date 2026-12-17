// The mock host keeps its state in localStorage, as the host does in its state file, so a page
// reload here is a panel reload. Each file gets a fresh browser.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";
import { DEFAULT_SETTINGS } from "../../types/guards";
import type { ConsoleEntry, ConsoleState } from "../../types/messages";

const STORAGE_KEY = "cc3-mock-state"; // webview-ui/src/dev/mock-host.ts

function bigState(n: number, maxEntries: number): ConsoleState {
  const entries: ConsoleEntry[] = Array.from({ length: n }, (_, i) => {
    const engine = i % 2 === 0 ? "extendscript" : "uxp";
    return {
      requestId: `bulk-${i}`,
      engine,
      input: `app.activeDocument.pages.item(${i}).textFrames.everyItem().getElements()`,
      timestamp: i,
      result: {
        requestId: `bulk-${i}`,
        engine,
        ok: true,
        result: {
          dataType: "ARRAY",
          response: [
            { dataType: "NUMBER", response: i },
            { dataType: "STRING", response: `frame-${i}` },
          ],
        },
        logs: [],
        durationMs: 1,
      },
    };
  });
  return {
    entries,
    inputHistory: Array.from({ length: n }, (_, i) => `'command-${i}'`),
    settings: {
      ...DEFAULT_SETTINGS,
      engine: "extendscript",
      fontSize: 14,
      initScripts: { uxp: "", extendscript: "" },
      undoPerCommand: false,
      transpileBypass: false,
      displayFilter: "all",
      maxEntries,
      maxHistory: maxEntries,
      maxDepth: 4,
    },
  };
}

async function startWith(panel: Panel, state: ConsoleState) {
  await panel.page.evaluate(([key, json]) => localStorage.setItem(key, json), [
    STORAGE_KEY,
    JSON.stringify(state),
  ] as const);
  const started = Date.now();
  await panel.page.reload();
  await panel.editor.waitFor();
  await expect
    .poll(() => panel.entryCount(), { timeout: 10000 })
    .toBe(Math.min(state.entries.length, state.settings.maxEntries ?? 10000));
  return Date.now() - started;
}

async function reload(panel: Panel) {
  await panel.page.reload();
  await panel.editor.waitFor();
}

async function meta(panel: Panel, command: string) {
  await panel.type(command);
  await panel.editor.press("Enter");
}

/**
 * Panel.run finds its entry by an index past the old count, and a trim keeps the count from
 * growing. So this waits for the newest entry instead.
 */
async function runTrimming(panel: Panel, code: string) {
  await panel.setEngine("es");
  await panel.type(code);
  await panel.runButton.click();
  const newest = panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();
  await expect.poll(() => newest.locator("pre").innerText()).toBe(code);
  await expect.poll(() => newest.getAttribute("data-state")).toBe("ok");
}

const inputsShown = (panel: Panel) =>
  panel.page
    .locator("[data-entry]:not([data-entry^='sys-']) pre")
    .allInnerTexts()
    .then((t) => t.map((s) => s.trim()));

describe(":cls and the clear buttons", () => {
  async function oneOfEach(panel: Panel) {
    await startWith(panel, bigState(0, 10000));
    await panel.run("'es-1'", { engine: "es" });
    await panel.run("'uxp-1'", { engine: "uxp" });
    await panel.setEngine("es");
    expect(await inputsShown(panel)).toEqual(["'es-1'", "'uxp-1'"]);
  }

  it.for([
    [":cls", ["'uxp-1'"]],
    [":cls all", []],
    [":cls uxp", ["'es-1'"]],
    [":cls es", ["'uxp-1'"]],
  ] as const)("%s leaves %j, and a reload keeps it so", async ([command, left], { panel }) => {
    await oneOfEach(panel);
    await meta(panel, command);
    await expect.poll(() => inputsShown(panel)).toEqual(left);
    await reload(panel);
    await expect.poll(() => inputsShown(panel)).toEqual(left);
  });

  it(":cls with a bad scope clears nothing, after a reload too", async ({ panel }) => {
    await oneOfEach(panel);
    await meta(panel, ":cls everything");
    await expect.poll(() => panel.entryCount()).toBe(3);
    await reload(panel);
    await expect.poll(() => inputsShown(panel)).toEqual(["'es-1'", "'uxp-1'"]);
    // The refusal was only shown in the UI, so it is not restored.
    expect(await panel.entryCount()).toBe(2);
  });

  // Clear in the top bar removes what the filter shows, whatever the engine. What is left is then
  // read under All.
  it.for([
    ["ExtendScript", ["'uxp-1'"], "Clear the ExtendScript output"],
    ["UXP", ["'es-1'"], "Clear the UXP output"],
    ["All", [], "Clear all output (both engines and system lines)"],
  ] as const)(
    "the top-bar clear under the %s filter leaves %j, and a reload keeps it so",
    { tags: ["regression"] },
    async ([chip, left, title], { panel }) => {
      await oneOfEach(panel);
      const chipButton = (name: string) => panel.page.locator("[aria-pressed]", { hasText: name });
      await chipButton(chip).first().click();
      await panel.page.getByTitle(title, { exact: true }).click();
      await chipButton("All").click();
      await expect.poll(() => inputsShown(panel)).toEqual(left);
      await reload(panel);
      await expect.poll(() => inputsShown(panel)).toEqual(left);
    },
  );

  it("the top-bar clear under All also clears system lines", async ({ panel }) => {
    await oneOfEach(panel);
    await meta(panel, ":help");
    await expect.poll(() => panel.page.locator("[data-entry^='sys-']").count()).toBe(1);
    await panel.page.locator("[aria-pressed]", { hasText: "All" }).click();
    await panel.page.getByTitle("Clear all output (both engines and system lines)").click();
    await expect.poll(() => panel.entryCount()).toBe(0);
  });

  it("the status-bar Clear history empties ArrowUp and leaves the output", async ({ panel }) => {
    await oneOfEach(panel);
    await panel.page.getByTitle("Clear the input history (:history clear)").click();
    await panel.type("");
    await panel.editor.press("ArrowUp");
    expect((await panel.editor.innerText()).trim()).toBe("");
    expect(await inputsShown(panel)).toEqual(["'es-1'", "'uxp-1'"]);
    await reload(panel);
    await panel.editor.press("ArrowUp");
    expect((await panel.editor.innerText()).trim()).toBe("");
    expect(await inputsShown(panel)).toEqual(["'es-1'", "'uxp-1'"]);
  });
});

describe(":history clear", () => {
  it("ArrowUp finds nothing afterwards, after a reload too", async ({ panel }) => {
    await startWith(panel, bigState(0, 10000));
    await panel.run("'remember me'", { engine: "es" });
    await meta(panel, ":history clear");
    const recalled = async () => {
      await panel.type("");
      await panel.editor.press("ArrowUp");
      return (await panel.editor.innerText()).trim();
    };
    expect(await recalled()).toBe("");
    await reload(panel);
    expect(await recalled()).toBe("");
    expect(await inputsShown(panel)).toEqual(["'remember me'"]);
  });

  it("on an empty history it is a no-op: no entry, no error", async ({ panel }) => {
    await startWith(panel, { ...bigState(0, 10000), inputHistory: [] });
    await meta(panel, ":history clear");
    await meta(panel, ":history clear");
    await panel.page.waitForTimeout(200);
    expect(await panel.entryCount()).toBe(0);
  });
});

// A deep memory must restore fast and stay windowed and responsive, and the trim notice must show
// once.
describe("a multi-thousand-entry session", () => {
  const N = 5000; // localStorage holds ~5M characters; 5000 entries is ~1.5MB

  it("restores quickly, windowed, scrolled to the newest entry", async ({ panel }) => {
    const ms = await startWith(panel, bigState(N, 10000));
    expect(ms).toBeLessThan(5000);
    expect(await panel.page.locator("[data-index]").count()).toBeLessThan(100);
    const newest = panel.page.locator(`[data-entry="bulk-${N - 1}"]`);
    await expect.poll(() => newest.count()).toBe(1);
    const box = await newest.boundingBox();
    expect(box && box.y < (panel.page.viewportSize()?.height ?? 0)).toBe(true);
    await panel.type("");
    await panel.editor.press("ArrowUp");
    expect((await panel.editor.innerText()).trim()).toBe(`'command-${N - 1}'`);
  });

  it("stays responsive: a command on top of it finishes within 3s", async ({ panel }) => {
    await startWith(panel, bigState(N, 10000));
    const started = Date.now();
    expect(await panel.run("6 * 7", { engine: "es" })).toMatchObject({ result: "42" });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(await panel.entryCount()).toBe(N + 1);
  });

  it(
    "at the cap, the next command drops the oldest and shows the notice once",
    { tags: ["regression"] },
    async ({ panel }) => {
      await startWith(panel, bigState(N, N));
      const notices = panel.page.getByText(/^— Entry limit \(5,000\) reached/);
      expect(await notices.count()).toBe(0);
      await runTrimming(panel, "'one more'");
      expect(await panel.entryCount()).toBe(N + 1);
      await expect.poll(() => notices.count()).toBe(1);
      await expect.poll(() => panel.page.locator('[data-entry="bulk-0"]').count()).toBe(0);
      await runTrimming(panel, "'and another'");
      // The notice counts against the cap, like any entry.
      expect(await panel.entryCount()).toBe(N);
      expect(await notices.count()).toBe(1);
    },
  );

  it("a lower Max entries, OK'd in Preferences, trims the output at once and says so", async ({
    panel,
  }) => {
    await startWith(panel, bigState(300, 10000));
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Memory" }).click();
      const input = p.getByLabel("Max entries", { exact: true });
      await input.fill("100");
      await input.press("Tab");
      expect(await panel.entryCount()).toBe(300);
      await p.getByRole("button", { name: "OK" }).click();
      await panel.waitPreferencesClosed();
    });
    // The newest 100 and the notice, before anything runs.
    await expect.poll(() => panel.entryCount()).toBe(101);
    await expect.poll(() => panel.page.getByText(/^— Entry limit \(100\) reached/).count()).toBe(1);
    await reload(panel);
    await expect.poll(() => panel.entryCount()).toBe(100);
  });
});

describe("the init scripts", () => {
  it("survive a reload, each engine its own", async ({ panel }) => {
    await panel.setInitScript("es", "var esInit = 1;");
    await panel.setInitScript("uxp", "var uxpInit = 2;");
    await reload(panel);
    expect(await panel.initScript("es")).toBe("var esInit = 1;");
    expect(await panel.initScript("uxp")).toBe("var uxpInit = 2;");
    await panel.setInitScript("es", "");
    await reload(panel);
    expect(await panel.initScript("es")).toBe("");
    expect(await panel.initScript("uxp")).toBe("var uxpInit = 2;");
  });
});
