// `panel` on whichever target the project's globalSetup provided: the headless Edge harness or the
// real panel in InDesign. test/ui/ runs against both; test/panel/ only the real one.
import { chromium } from "playwright-core";
import { test as base } from "vite-plus/test";
import { connect, Panel } from "./panel";
import { provided } from "./provided";

// With no document open the init scripts warn: that is the panel working, not the case, so it is
// reported once and left out of `logs`.
const INIT_FAILED = /^"Init script failed: /;
let initWarned = false;

function withoutInitWarnings(panel: Panel) {
  const run = panel.run.bind(panel);
  panel.run = async (code, opts) => {
    const got = await run(code, opts);
    const warning = got.logs.find((l) => INIT_FAILED.test(l));
    if (warning && !initWarned) {
      initWarned = true;
      console.warn(`note: the panel's init script warns — ${warning}`);
    }
    got.logs = got.logs.filter((l) => !INIT_FAILED.test(l));
    return got;
  };
  return panel;
}

export const test = base.extend<{ panel: Panel }>({
  panel: [
    // oxlint-disable-next-line no-empty-pattern -- Vitest reads the fixture's dependencies from this pattern
    async ({}, use) => {
      const target = provided("target");
      if (target.kind === "panel") {
        const { browser, panel } = await connect(target.cdpUrl);
        // Never the user's init files: a plugin reloaded since the setup reads its
        // data folder again, so each file points the host at the run's scratch folder.
        await panel.setInitFolder(provided("initScratch"));
        await use(withoutInitWarnings(panel));
        await browser.close(); // over CDP this only disconnects
        return;
      }
      // A fresh browser per file: empty localStorage, so the mock host serves
      // its fixtures.
      const browser = await chromium.launch({
        channel: process.env.CC3_BROWSER_CHANNEL ?? "msedge",
        headless: true,
      });
      const page = await browser.newPage({ viewport: { width: 420, height: 720 } });
      await page.goto(target.url);
      await page.locator(".cm-content").waitFor();
      await use(new Panel(page));
      await browser.close();
    },
    { scope: "file" },
  ],
});

export const it = test;

export const target = () => provided("target").kind;
