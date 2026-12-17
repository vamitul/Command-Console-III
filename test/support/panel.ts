// Drives the real panel over WebView2's DevTools port, or the browser harness. Input goes straight
// into the page, so a test cannot show that InDesign eats a key before the panel sees it.
import { expect } from "vite-plus/test";
import {
  chromium,
  type Browser,
  type FrameLocator,
  type Locator,
  type Page,
} from "playwright-core";

export type Engine = "es" | "uxp";

export interface RenderedEntry {
  state: string | undefined;
  engine: Engine;
  result: string | null;
  error: string | null;
  logs: string[];
}

export interface RunOptions {
  via?: "button" | "enter";
  engine?: Engine;
}

const RUN_TIMEOUT_MS = 20000;

export async function connect(cdpUrl: string) {
  const browser = await chromium.connectOverCDP(cdpUrl);
  const page = browser
    .contexts()
    .flatMap((c) => c.pages())
    .find((p) => /\/dist\/webview\/index\.html$/i.test(p.url()));
  if (!page) throw new Error(`no panel page at ${cdpUrl}`);
  return { browser, panel: new Panel(page, cdpUrl) };
}

/**
 * The Preferences page: an iframe in the harness, a separate page of the plugin's browser in the
 * real panel.
 */
export type PrefsRoot = Page | FrameLocator;

const PREFS_URL = /\/prefs\.html$/;
const PREFS_WAIT_MS = 15000;

export class Panel {
  readonly editor: Locator;
  readonly runButton: Locator;
  readonly engineButton: Locator;
  readonly undoButton: Locator;

  constructor(
    readonly page: Page,
    private readonly cdpUrl?: string,
  ) {
    this.editor = page.locator(".cm-content");
    this.runButton = page.getByTitle("Enter runs · Shift+Enter new line");
    this.engineButton = page.getByTitle("Switch engine");
    this.undoButton = page.getByTitle(
      /^(One undo step per command|Default per-operation undo) — click/,
    );
  }

  async engine(): Promise<Engine> {
    const e = await this.engineButton.getAttribute("data-engine");
    return e === "uxp" ? "uxp" : "es";
  }

  async setEngine(engine: Engine) {
    if ((await this.engine()) !== engine) await this.engineButton.click();
    if ((await this.engine()) !== engine) throw new Error(`could not switch to ${engine}`);
  }

  private restoreWatched = false;

  /**
   * Waits for the saved state, which lands after the editor shows. A setEngine before that would be
   * undone by the restore.
   */
  async reload() {
    if (!this.restoreWatched) {
      this.restoreWatched = true;
      await this.page.addInitScript(() => {
        window.addEventListener("message", (ev) => {
          if (ev.data?.action === "STATE_RESTORED")
            (window as { __cc3Restored?: boolean }).__cc3Restored = true;
        });
      });
    }
    await this.page.reload();
    await this.editor.waitFor();
    await this.page.waitForFunction(
      () => (window as { __cc3Restored?: boolean }).__cc3Restored,
      undefined,
      {
        timeout: 10000,
      },
    );
  }

  /**
   * Sets the folder the init scripts are read from; `null` goes back to the data folder. Only in
   * the real panel, in a probe build (PROBE_INIT_FOLDER).
   */
  async setInitFolder(folder: string | null) {
    const got = await this.page.evaluate(
      (f) =>
        new Promise<unknown>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("no PROBE_INIT_FOLDER_SET")), 5000);
          const onMessage = (e: MessageEvent) => {
            if (e.data?.action !== "PROBE_INIT_FOLDER_SET") return;
            clearTimeout(timer);
            window.removeEventListener("message", onMessage);
            resolve(e.data.payload);
          };
          window.addEventListener("message", onMessage);
          (window as unknown as { uxpHost: { postMessage(m: unknown): void } }).uxpHost.postMessage(
            { action: "PROBE_INIT_FOLDER", payload: { folder: f } },
          );
        }),
      folder,
    );
    if (JSON.stringify(got) !== JSON.stringify({ folder }))
      throw new Error(`the host did not take the init folder ${folder}: ${JSON.stringify(got)}`);
  }

  async undoPerCommand(): Promise<boolean> {
    return ((await this.undoButton.getAttribute("title")) ?? "").startsWith("One undo step");
  }

  async setUndoPerCommand(on: boolean) {
    if ((await this.undoPerCommand()) === on) return;
    await this.undoButton.click();
    for (let i = 0; i < 40 && (await this.undoPerCommand()) !== on; i++) {
      await this.page.waitForTimeout(50);
    }
    if ((await this.undoPerCommand()) !== on)
      throw new Error(`could not set undo per command ${on}`);
  }

  get gear(): Locator {
    // The Console and the Inspector each have one. The hidden tab's is invisible.
    return this.page.getByTitle("Preferences", { exact: true }).filter({ visible: true });
  }

  /**
   * The real dialog's pages, with the connection that sees them. Each look needs a new connection,
   * because the dialog is a new target.
   */
  private async realPrefsPages(): Promise<{ pages: Page[]; browser: Browser }> {
    const browser = await chromium.connectOverCDP(this.cdpUrl!);
    const pages = browser
      .contexts()
      .flatMap((c) => c.pages())
      .filter((p) => PREFS_URL.test(p.url()) && !p.isClosed());
    return { pages, browser };
  }

  /** The real dialog's page, when one is open. The caller closes `browser`. */
  private async realPrefsPage(): Promise<{ page: Page; browser: Browser } | null> {
    if (!this.cdpUrl) return null;
    const { pages, browser } = await this.realPrefsPages();
    if (pages.length > 0) return { page: pages[0], browser };
    await browser.close();
    return null;
  }

  async preferencesCount(): Promise<number> {
    if (!this.cdpUrl) return this.page.locator("[data-mock-prefs]").count();
    const { pages, browser } = await this.realPrefsPages();
    await browser.close();
    return pages.length;
  }

  async preferencesOpen(): Promise<boolean> {
    return (await this.preferencesCount()) > 0;
  }

  /**
   * A dialog left open blocks InDesign, so one that is still up after `fn` is cancelled, and this
   * throws if that fails. `opened`: the host has already opened the dialog, so the gear is not
   * pressed.
   */
  async withPreferences<T>(
    fn: (prefs: PrefsRoot) => Promise<T>,
    { opened = false }: { opened?: boolean } = {},
  ): Promise<T> {
    let browser: Browser | undefined;
    let root: PrefsRoot;
    if (!opened) await this.gear.click();
    try {
      if (!this.cdpUrl) {
        await this.page.locator("[data-mock-prefs]").waitFor();
        root = this.page.frameLocator("[data-mock-prefs] iframe");
        await root.getByRole("button", { name: "OK" }).waitFor();
      } else {
        const end = Date.now() + PREFS_WAIT_MS;
        let got = await this.realPrefsPage();
        while (!got && Date.now() < end) {
          await this.page.waitForTimeout(250);
          got = await this.realPrefsPage();
        }
        if (!got) throw new Error("the Preferences dialog did not open");
        browser = got.browser;
        root = got.page;
        await root.getByRole("button", { name: "OK" }).waitFor();
      }
    } catch (e) {
      await this.closeStrayPreferences();
      await browser?.close();
      throw e;
    }
    try {
      return await fn(root);
    } finally {
      try {
        await this.closePreferences(root);
      } finally {
        await browser?.close();
      }
    }
  }

  private async closePreferences(root: PrefsRoot) {
    if (!(await this.preferencesOpen())) return;
    try {
      await root.getByRole("button", { name: "Cancel" }).click({ timeout: 3000 });
    } catch {
      await this.closeStrayPreferences();
    }
    for (let i = 0; i < 40 && (await this.preferencesOpen()); i++) {
      await this.page.waitForTimeout(100);
    }
    if (await this.preferencesOpen()) throw new Error("the Preferences dialog would not close");
  }

  async closeStrayPreferences() {
    if (!this.cdpUrl) {
      await this.page
        .locator("[data-mock-prefs-close]")
        .click({ timeout: 1000 })
        .catch(() => {});
      return;
    }
    const got = await this.realPrefsPage();
    if (!got) return;
    try {
      await got.page.evaluate(() =>
        (window as unknown as { uxpHost: { postMessage(m: unknown): void } }).uxpHost.postMessage({
          action: "PREFS_CANCEL",
          payload: { category: "general" },
        }),
      );
      await this.page.waitForTimeout(500);
    } finally {
      await got.browser.close();
    }
  }

  async waitPreferencesClosed() {
    for (let i = 0; i < 100 && (await this.preferencesOpen()); i++) {
      await this.page.waitForTimeout(100);
    }
    if (await this.preferencesOpen()) throw new Error("the Preferences dialog stayed open");
  }

  async maxDepth(): Promise<number> {
    return this.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Memory" }).click();
      return Number(await p.getByLabel("Max depth", { exact: true }).inputValue());
    });
  }

  async setMaxDepth(depth: number) {
    await this.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Memory" }).click();
      await p.getByLabel("Max depth", { exact: true }).fill(String(depth));
      await p.getByRole("button", { name: "OK" }).click();
      await this.waitPreferencesClosed();
    });
    if ((await this.maxDepth()) !== depth) throw new Error(`could not set max depth ${depth}`);
  }

  async allowAgents(): Promise<boolean> {
    return this.withPreferences(async (p) => {
      await p.getByRole("button", { name: "AI agents" }).click();
      return p.getByLabel("Allow agents to run code in InDesign").isChecked();
    });
  }

  async setAllowAgents(on: boolean) {
    await this.withPreferences(async (p) => {
      await p.getByRole("button", { name: "AI agents" }).click();
      await p.getByLabel("Allow agents to run code in InDesign").setChecked(on);
      await p.getByRole("button", { name: "OK" }).click();
      await this.waitPreferencesClosed();
    });
  }

  async initScript(engine: Engine): Promise<string> {
    return this.withPreferences(async (p) => {
      await p.getByRole("button", { name: this.initPage(engine) }).click();
      return this.scriptText(p, engine);
    });
  }

  /** The editor's text. CodeMirror has no input value, so it is read line by line. */
  async scriptText(root: PrefsRoot, engine: Engine): Promise<string> {
    const lines = await this.initField(root, engine)
      .locator(".cm-line")
      .evaluateAll((els) => els.map((el) => el.textContent ?? ""));
    return lines.join("\n");
  }

  async setInitScript(engine: Engine, script: string) {
    await this.withPreferences(async (p) => {
      await p.getByRole("button", { name: this.initPage(engine) }).click();
      await this.initField(p, engine).fill(script);
      await p.getByRole("button", { name: "OK" }).click();
      await this.waitPreferencesClosed();
    });
    if ((await this.initScript(engine)) !== script) {
      throw new Error(`could not set the ${engine} init script`);
    }
  }

  async hiddenToasts(): Promise<number> {
    return this.withPreferences(async (p) => {
      await p.getByRole("button", { name: "General" }).click();
      return Number(await p.locator('[data-part="hidden-toasts"]').textContent());
    });
  }

  async consoleFont(): Promise<{ font: string; ligatures: boolean }> {
    return this.withPreferences(async (p) => {
      await p.getByRole("button", { name: "General" }).click();
      return {
        font: await p.getByLabel("Console font", { exact: true }).inputValue(),
        ligatures: await p.getByLabel("Ligatures", { exact: true }).isChecked(),
      };
    });
  }

  /**
   * The ligatures switch is disabled for Source Code Pro, so with that font `ligatures` must be the
   * value it already has.
   */
  async setConsoleFont(font: string, ligatures: boolean) {
    await this.withPreferences(async (p) => {
      await p.getByRole("button", { name: "General" }).click();
      await p.getByLabel("Console font", { exact: true }).selectOption(font);
      const check = p.getByLabel("Ligatures", { exact: true });
      if ((await check.isEnabled()) && (await check.isChecked()) !== ligatures) await check.click();
      await p.getByRole("button", { name: "OK" }).click();
      await this.waitPreferencesClosed();
    });
    const now = await this.consoleFont();
    if (now.font !== font || now.ligatures !== ligatures) {
      throw new Error(`could not set the console font ${font}, ligatures ${ligatures}`);
    }
  }

  async fontSize(): Promise<number> {
    const text = await this.page.getByTitle("Console font size", { exact: true }).innerText();
    return Number(text.trim().replace("px", ""));
  }

  async setFontSize(want: number) {
    const trigger = this.page.getByTitle("Console font size", { exact: true });
    await trigger.click();
    for (let i = 0; i < 30 && (await this.fontSize()) !== want; i++) {
      const was = await this.fontSize();
      await this.page.getByTitle(was < want ? "Increase" : "Decrease", { exact: true }).click();
      await expect.poll(() => this.fontSize()).not.toBe(was);
    }
    await trigger.click();
    if ((await this.fontSize()) !== want) throw new Error(`could not set the font size ${want}`);
  }

  async unhideToasts() {
    await this.withPreferences(async (p) => {
      await p.getByRole("button", { name: "General" }).click();
      const hidden = Number(await p.locator('[data-part="hidden-toasts"]').textContent());
      if (hidden === 0) return;
      await p.getByRole("button", { name: "Reset", exact: true }).click();
      await p.getByRole("button", { name: "OK" }).click();
      await this.waitPreferencesClosed();
    });
  }

  private initPage(engine: Engine) {
    return engine === "es" ? "ExtendScript Init" : "UXP Init";
  }

  private initField(root: PrefsRoot, engine: Engine) {
    return root.getByLabel(engine === "es" ? /ExtendScript init script/ : /UXP init script/);
  }

  async filter() {
    return this.page.locator('button[aria-pressed="true"]').first().getAttribute("title");
  }

  async setFilter(title: string) {
    await this.page.getByTitle(title, { exact: true }).click();
  }

  /** How many entries the output holds, including those that are not mounted. */
  async entryCount() {
    return Number(await this.page.locator("[data-count]").getAttribute("data-count"));
  }

  async type(code: string) {
    await this.editor.fill(code);
  }

  /**
   * Runs `code`, waits for its entry to finish, and returns the entry's parts as the text the panel
   * shows.
   */
  async run(code: string, { via = "button", engine }: RunOptions = {}): Promise<RenderedEntry> {
    if (engine) await this.setEngine(engine);
    const before = await this.entryCount();
    await this.type(code);
    if (via === "enter") await this.editor.press("Enter");
    else await this.runButton.click();
    const id = await this.newEntry(before);
    const entry = this.page.locator(`[data-entry="${id}"]`);
    await this.page.waitForFunction(
      (id) =>
        document.querySelector<HTMLElement>(`[data-entry="${id}"]`)?.dataset.state !== "running",
      id,
      { timeout: RUN_TIMEOUT_MS },
    );
    return this.read(entry);
  }

  /**
   * The first new entry that is not a system notice. Found by index, because the output mounts only
   * the entries near the view: an old one that scrolls into view is not new.
   */
  async newEntry(before: number): Promise<string> {
    const handle = await this.page.waitForFunction(
      (before) =>
        [...document.querySelectorAll<HTMLElement>("[data-index]")]
          .filter((row) => Number(row.dataset.index) >= before)
          .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index))
          .map((row) => row.querySelector<HTMLElement>("[data-entry]")?.dataset.entry)
          .find((id) => id && !id.startsWith("sys-")),
      before,
      { timeout: RUN_TIMEOUT_MS },
    );
    return (await handle.jsonValue()) as string;
  }

  async read(entry: Locator): Promise<RenderedEntry> {
    return entry.evaluate((el: HTMLElement) => {
      const text = (sel: string) =>
        el.querySelector<HTMLElement>(sel)?.innerText.replace(/^←\s*/, "").trim() ?? null;
      return {
        state: el.dataset.state,
        engine: el.dataset.engine === "uxp" ? "uxp" : "es",
        result: text('[data-part="result"]'),
        error: text('[data-part="error"]'),
        logs: [...el.querySelectorAll<HTMLElement>('[data-part="log"]')].map((l) =>
          l.innerText.trim(),
        ),
      };
    });
  }
}
