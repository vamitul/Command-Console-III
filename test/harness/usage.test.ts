// Harness only. The real panel's dev and test builds have no usage data at all
// (KTM-D07), so the mock stands in: `?telemetry=ask` is a first start, `?notice=1` an incident
// notice.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

async function load(panel: Panel, search: string) {
  const url = new URL(panel.page.url());
  url.search = search;
  await panel.page.goto(url.toString());
  await panel.page.locator(".cm-content").waitFor();
}

const form = (panel: Panel) => panel.page.getByRole("dialog", { name: "Usage data" });
const mockUsage = (panel: Panel) =>
  panel.page.evaluate(
    () =>
      (
        window as unknown as {
          __cc3MockUsage: { counts: string[]; answers: unknown[]; opened: string[] };
        }
      ).__cc3MockUsage,
  );

describe("the first-run form", () => {
  it("covers the panel until a button is pressed; Esc does not close it", async ({ panel }) => {
    await load(panel, "?telemetry=ask");
    await form(panel).waitFor();
    await panel.page.keyboard.press("Escape");
    expect(await form(panel).count()).toBe(1);
    const tabs = panel.page.getByRole("button", { name: "Inspector" });
    await expect(tabs.click({ timeout: 500 })).rejects.toThrow();
    await form(panel)
      .getByRole("checkbox", { name: /Feature use/ })
      .check();
    await form(panel).getByRole("button", { name: "OK" }).click();
    await form(panel).waitFor({ state: "detached" });
    expect((await mockUsage(panel)).answers).toEqual([{ share: true, fields: ["features"] }]);
  });

  it("a decided user sees no form (negative)", async ({ panel }) => {
    await load(panel, "");
    await panel.page.waitForTimeout(300);
    expect(await form(panel).count()).toBe(0);
  });

  it("its privacy link asks the host, which owns the URL", async ({ panel }) => {
    await load(panel, "?telemetry=ask");
    await form(panel).getByRole("button", { name: "Privacy policy" }).click();
    expect((await mockUsage(panel)).opened).toEqual(["privacy"]);
  });
});

describe("counting Inspector pages", () => {
  it("each page shown is one count; the console counts nothing (negative)", async ({ panel }) => {
    await load(panel, "");
    expect((await mockUsage(panel)).counts).toEqual([]);
    await panel.page.getByRole("button", { name: "Inspector" }).click();
    await expect.poll(async () => (await mockUsage(panel)).counts).toEqual(["inspector_pages"]);
  });
});

describe("the incident notice", () => {
  it("shows above the tabs until closed", async ({ panel }) => {
    await load(panel, "?notice=1");
    const notice = panel.page.getByRole("alert").filter({ hasText: "security incident" });
    await notice.waitFor();
    // The harness's own mock-host toolbar sits over the top-right corner, where the close button
    // is: the click goes to the button itself.
    await notice.getByRole("button", { name: "Close the notice" }).dispatchEvent("click");
    await notice.waitFor({ state: "detached" });
  });
});

describe("Preferences › Usage data", () => {
  it("shares from the page after OK: the install ID and the last report show", async ({
    panel,
  }) => {
    await load(panel, "");
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Usage data" }).click();
      await p.getByRole("checkbox", { name: /Share usage data/ }).check();
      await p.getByRole("button", { name: "OK" }).click();
      await panel.waitPreferencesClosed();
    });
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Usage data" }).click();
      expect(await p.locator("[data-part=usage-id]").textContent()).toMatch(/^[0-9a-f]{32}$/);
      expect(await p.locator("[data-part=usage-last-sent]").textContent()).toContain('"schema": 1');
    });
  });
});
