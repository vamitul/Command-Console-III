// Where the toast sits and how it behaves is in test/harness/toasts.test.ts.
import { expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

const TOAST = '[data-toast="uxp-returned-promise"]';
const toast = (panel: Panel) => panel.page.locator(TOAST);

// A "Don't show again" from an earlier run would hide it: Preferences' Reset and OK, as a user would.
const unhide = (panel: Panel) => panel.unhideToasts();

it("a UXP command returning a Promise shows a Promise and raises the hint", async ({ panel }) => {
  await unhide(panel);
  const shown = await panel.run("Promise.resolve(1)", { engine: "uxp" });
  expect(shown).toMatchObject({ state: "ok", result: expect.stringContaining("Promise") });
  await toast(panel).waitFor();
  await panel.page.getByTitle("Close", { exact: true }).click();
  await toast(panel).waitFor({ state: "detached" });
});

it("a plain value raises no hint (negative)", async ({ panel }) => {
  await unhide(panel);
  expect(await panel.run("1 + 1", { engine: "uxp" })).toMatchObject({ state: "ok" });
  expect(await toast(panel).count()).toBe(0);
});

// CC3-T08: $M is not kept on the UXP engine. `typeof $M` reads it and changes nothing, so the
// ExtendScript session's own $M is left as it was.
const MEMORY = '[data-toast="uxp-no-session-memory"]';

it("a UXP command that uses $M raises the session-memory toast", async ({ panel }) => {
  await unhide(panel);
  expect(await panel.run("typeof $M", { engine: "uxp" })).toMatchObject({ state: "ok" });
  await panel.page.locator(MEMORY).waitFor();
  await panel.page.getByTitle("Close", { exact: true }).click();
  await panel.page.locator(MEMORY).waitFor({ state: "detached" });
});

it("ExtendScript keeps $M, and a UXP command without it: no toast (negative)", async ({
  panel,
}) => {
  await unhide(panel);
  expect(await panel.run("typeof $M", { engine: "es" })).toMatchObject({ state: "ok" });
  expect(await panel.run("'$M'", { engine: "uxp" })).toMatchObject({ state: "ok" });
  expect(await panel.page.locator(MEMORY).count()).toBe(0);
});
