// Harness only. The mock host serves its cached dictionary as stale with the page's
// `?stale` query.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

const toast = (panel: Panel) => panel.page.locator('[data-toast="dictionary-stale"]');
const generating = (panel: Panel) =>
  panel.page.getByRole("dialog", { name: "Scripting dictionary" });

async function load(panel: Panel, stale: boolean) {
  const url = new URL(panel.page.url());
  url.search = stale ? "?stale" : "";
  await panel.page.goto(url.toString());
  await panel.page.locator(".cm-content").waitFor();
}

describe("a changed DOM is offered, not forced", () => {
  it("a current dictionary raises nothing (negative)", async ({ panel }) => {
    await load(panel, false);
    await panel.page.waitForTimeout(500);
    expect(await toast(panel).count()).toBe(0);
    expect(await generating(panel).count()).toBe(0);
  });

  it("a stale one raises the toast and nothing runs until Update now", async ({ panel }) => {
    await load(panel, true);
    await toast(panel).waitFor();
    expect(await toast(panel).textContent()).toContain("InDesign's DOM seems to have been updated");
    expect(await generating(panel).count()).toBe(0);
    await toast(panel).getByRole("button", { name: "Update now" }).click();
    await generating(panel).waitFor();
    await generating(panel).waitFor({ state: "detached", timeout: 20_000 });
    expect(await toast(panel).count()).toBe(0);
  });

  it("shows over the Inspector when that tab is open, and takes clicks there", async ({
    panel,
  }) => {
    // A larger Inspector text than the default, which must not reach the toast.
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Inspector", exact: true }).click();
      await p.getByLabel("Text size", { exact: true }).fill("20");
      await p.getByLabel("Text size", { exact: true }).press("Tab");
      await p.getByRole("button", { name: "OK" }).click();
      await panel.waitPreferencesClosed();
    });
    // The page raises it at load, on the Console; switching within its 8 s moves it over.
    await load(panel, true);
    const size = () =>
      toast(panel).evaluate((el) => getComputedStyle(el.querySelector("div div")!).fontSize);
    await toast(panel).waitFor();
    const onConsole = await size();
    await panel.page.getByRole("button", { name: "Inspector", exact: true }).click();
    const shown = toast(panel);
    await shown.waitFor();
    // The Inspector's own text size does not reach it.
    expect(await size()).toBe(onConsole);
    expect(await shown.isVisible()).toBe(true);
    const inAnchor = await shown.evaluate(
      (el) => el.parentElement?.dataset.part === "toast-anchor",
    );
    expect(inAnchor).toBe(true);
    await shown.getByTitle("Close").click();
    await shown.waitFor({ state: "detached" });
    await panel.page.getByRole("button", { name: "Console", exact: true }).click();
  });

  it("Preferences › Inspector says the DOM changed; Regenerate comes back on the draft", async ({
    panel,
  }) => {
    await load(panel, true);
    await toast(panel).waitFor();
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Inspector", exact: true }).click();
      const block = p.locator('[data-part="dictionary"]');
      await expect.poll(() => block.textContent()).toContain("Generated from InDesign");
      expect(await block.textContent()).toContain("InDesign's DOM has changed since");
      // An edit not yet OK'd survives the round trip.
      const advanced = p.getByRole("checkbox", { name: "Advanced search" });
      const was = await advanced.isChecked();
      await advanced.click();
      await p.getByRole("button", { name: "Regenerate" }).click();
      await panel.waitPreferencesClosed();
      await generating(panel).waitFor();
      await generating(panel).waitFor({ state: "detached", timeout: 20_000 });
      // The mock host reopens the dialog on the draft after the generation.
      await expect.poll(() => panel.preferencesOpen(), { timeout: 10_000 }).toBe(true);
      await expect
        .poll(() => block.textContent().catch(() => ""))
        .toContain("Generated from InDesign");
      expect(await block.textContent()).not.toContain("changed since");
      expect(await advanced.isChecked()).toBe(!was);
      await p.getByRole("button", { name: "Cancel" }).click();
      await panel.waitPreferencesClosed();
    });
  });

  it("the drawer has no Regenerate: it lives in Preferences only", async ({ panel }) => {
    await load(panel, false);
    await panel.page.getByRole("button", { name: "Inspector", exact: true }).click();
    await panel.page.getByTitle("Class list").click();
    await panel.page
      .getByText(/classes$/)
      .first()
      .waitFor();
    expect(await panel.page.getByRole("button", { name: "Regenerate" }).count()).toBe(0);
    await panel.page.getByTitle("Class list").click();
    await panel.page.getByRole("button", { name: "Console", exact: true }).click();
  });
});
