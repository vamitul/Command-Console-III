// Harness only: the modal state while the dictionary is generated. The
// mock host starts with a current dictionary, as a cached one is; its toolbar (folded to its label
// until opened) runs a generation (1,100 classes in batches of 50) or one that fails half way.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

const dialog = (panel: Panel) => panel.page.getByRole("dialog", { name: "Scripting dictionary" });
/** A button of the mock host's toolbar, which is folded to its label until opened. */
const toolbar = (panel: Panel, name: string) => ({
  click: async () => {
    await panel.page.evaluate(() => {
      const bar = [...document.querySelectorAll("details")].find((d) =>
        d.querySelector("summary")?.textContent?.includes("mock host"),
      );
      if (bar) bar.open = true;
    });
    await panel.page.getByRole("button", { name, exact: true }).click();
  },
});

const inputCovered = (panel: Panel) =>
  panel.editor.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return top !== null && top.closest('[role="dialog"]') !== null;
  });

describe("the dictionary's modal state", () => {
  it("shows nothing with a current dictionary", async ({ panel }) => {
    await panel.page.waitForTimeout(300);
    expect(await dialog(panel).count()).toBe(0);
  });

  it("covers the whole panel while generating, counts up to the total, and goes", async ({
    panel,
  }) => {
    await toolbar(panel, "generate dictionary").click();
    await dialog(panel).waitFor();
    expect(await inputCovered(panel)).toBe(true);
    const bar = panel.page.getByRole("progressbar");
    expect(await bar.getAttribute("aria-valuemax")).toBe("1100");
    await expect.poll(() => bar.getAttribute("aria-valuenow"), { timeout: 10000 }).toBe("1100");
    await dialog(panel).waitFor({ state: "detached", timeout: 5000 });
    expect(await inputCovered(panel)).toBe(false);
    await panel.run("1 + 1", { engine: "uxp" });
  });

  it("a failure says why; Retry generates again; Close gives the console back", async ({
    panel,
  }) => {
    await toolbar(panel, "fail dictionary").click();
    await panel.page.getByText("a modal dialog is open in InDesign").waitFor({ timeout: 10000 });
    await panel.page.getByRole("button", { name: "Retry" }).click();
    await panel.page.getByRole("progressbar").waitFor();
    await dialog(panel).waitFor({ state: "detached", timeout: 10000 });

    await toolbar(panel, "fail dictionary").click();
    await panel.page.getByRole("button", { name: "Close" }).waitFor({ timeout: 10000 });
    await panel.page.getByRole("button", { name: "Close" }).click();
    await dialog(panel).waitFor({ state: "detached" });
    expect(await inputCovered(panel)).toBe(false);
    await panel.run("2 + 2", { engine: "uxp" });
  });

  it(
    "the panel takes input as soon as the dialog is gone [T206]",
    { tags: ["regression"] },
    async ({ panel }) => {
      await toolbar(panel, "fail dictionary").click();
      await panel.page.getByRole("button", { name: "Close" }).waitFor({ timeout: 10000 });
      const inert = await panel.page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const open = document.querySelector('[role="dialog"]')!;
            new MutationObserver((_, observer) => {
              if (open.isConnected) return;
              observer.disconnect();
              resolve(document.querySelector("main")!.inert);
            }).observe(document.body, { childList: true, subtree: true });
            [...open.querySelectorAll("button")].find((b) => b.textContent === "Close")!.click();
          }),
      );
      expect(inert).toBe(false);
    },
  );
});
