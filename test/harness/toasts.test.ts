// Harness only. The mock host raises the promise hint for a UXP command that
// returns a Promise, as the real host does (test/ui/toasts.test.ts). "Don't show again"
// persists with the settings, so a reload here is a panel reload.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

const TOAST = '[data-toast="uxp-returned-promise"]';
const PROMISE = "Promise.resolve(1)";

const toast = (panel: Panel) => panel.page.locator(TOAST);

const hiddenCount = (panel: Panel) => panel.hiddenToasts();

describe("toasts", () => {
  it("a UXP command returning a Promise raises the hint, under the top bar", async ({ panel }) => {
    await panel.run(PROMISE, { engine: "uxp" });
    await toast(panel).waitFor();
    const box = (await toast(panel).boundingBox())!;
    const bar = (await panel.gear.boundingBox())!;
    const input = (await panel.editor.boundingBox())!;
    expect(box.y).toBeGreaterThan(bar.y + bar.height);
    expect(box.y + box.height).toBeLessThan(input.y);
    expect(box.width).toBeLessThanOrEqual(360);
    expect(Math.abs(box.x + box.width / 2 - 210)).toBeLessThan(2);
    const filter = await toast(panel).evaluate((el) => getComputedStyle(el).backdropFilter);
    expect(filter).toContain("blur");
    await panel.page.getByTitle("Close", { exact: true }).click();
    await toast(panel).waitFor({ state: "detached" });
  });

  it("a repeat counts up instead of stacking; a plain value raises nothing", async ({ panel }) => {
    await panel.run(PROMISE, { engine: "uxp" });
    await panel.run(PROMISE, { engine: "uxp" });
    await expect.poll(() => toast(panel).getAttribute("data-toast-count")).toBe("2");
    expect(await toast(panel).count()).toBe(1);
    await panel.page.getByTitle("Close", { exact: true }).click();
    await toast(panel).waitFor({ state: "detached" });
    await panel.run("1 + 1", { engine: "uxp" });
    await panel.page.waitForTimeout(300);
    expect(await toast(panel).count()).toBe(0);
  });

  it("an ES command returning a Promise raises nothing", async ({ panel }) => {
    await panel.run(PROMISE, { engine: "es" });
    await panel.page.waitForTimeout(300);
    expect(await toast(panel).count()).toBe(0);
  });

  it("goes by itself after 8 s", async ({ panel }) => {
    await panel.run(PROMISE, { engine: "uxp" });
    await toast(panel).waitFor();
    await panel.page.waitForTimeout(7000);
    expect(await toast(panel).count()).toBe(1);
    await toast(panel).waitFor({ state: "detached", timeout: 3000 });
  });

  it("don't show again holds across a reload, and Reset in Settings undoes it", async ({
    panel,
  }) => {
    expect(await hiddenCount(panel)).toBe(0);
    await panel.run(PROMISE, { engine: "uxp" });
    await panel.page.getByText("Don’t show again").click();
    await toast(panel).waitFor({ state: "detached" });
    await expect.poll(() => hiddenCount(panel)).toBe(1);

    await panel.page.reload();
    await panel.editor.waitFor();
    await panel.run(PROMISE, { engine: "uxp" });
    await panel.page.waitForTimeout(300);
    expect(await toast(panel).count()).toBe(0);
    expect(await hiddenCount(panel)).toBe(1);

    await panel.unhideToasts();
    expect(await hiddenCount(panel)).toBe(0);
    await panel.run(PROMISE, { engine: "uxp" });
    await toast(panel).waitFor();
  });
});
