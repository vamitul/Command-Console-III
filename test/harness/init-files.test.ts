// Harness only. The mock host stands in for the host's file pickers:
// the "picker" answers with what the test sets in `window.__cc3MockPick` (a script's text, "cancel"
// or "error"). In the real panel a picker is not driven unattended.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel, PrefsRoot } from "../support/panel";

const pick = (panel: Panel, answer: string | undefined) =>
  panel.page.evaluate((a) => {
    (window as unknown as { __cc3MockPick?: string }).__cc3MockPick = a;
  }, answer);

async function typeScript(p: PrefsRoot, text: string) {
  const editor = p.getByLabel(/ExtendScript init script/);
  await editor.click();
  await editor.press("Control+A");
  await editor.pressSequentially(text);
}

/**
 * Waits for the picker's answer: Load is enabled again, the script shows `want`, and the dialog
 * never closed.
 */
async function answeredWith(panel: Panel, p: PrefsRoot, want: string) {
  await expect.poll(() => p.getByRole("button", { name: "Load…" }).isEnabled()).toBe(true);
  expect(await panel.scriptText(p, "es")).toBe(want);
  expect(await panel.preferencesCount()).toBe(1);
}

describe("Load and Save", () => {
  it("Load replaces the draft with the file's text; Cancel then reverts it", async ({ panel }) => {
    const was = await panel.initScript("es");
    await pick(panel, "var fromFile = 1;");
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "ExtendScript Init" }).click();
      await typeScript(p, "var mine = 0;");
      await p.getByRole("button", { name: "Load…" }).click();
      await answeredWith(panel, p, "var fromFile = 1;");
      await p.getByRole("button", { name: "Cancel" }).click();
      await panel.waitPreferencesClosed();
    });
    expect(await panel.initScript("es")).toBe(was);
  });

  it("OK after a load stores the loaded text", async ({ panel }) => {
    const was = await panel.initScript("es");
    try {
      await pick(panel, "var stored = 2;");
      await panel.withPreferences(async (p) => {
        await p.getByRole("button", { name: "ExtendScript Init" }).click();
        await p.getByRole("button", { name: "Load…" }).click();
        await answeredWith(panel, p, "var stored = 2;");
        await p.getByRole("button", { name: "OK" }).click();
        await panel.waitPreferencesClosed();
      });
      expect(await panel.initScript("es")).toBe("var stored = 2;");
    } finally {
      await panel.setInitScript("es", was);
    }
  });

  it("a cancelled pick keeps the draft, and says nothing (negative)", async ({ panel }) => {
    await pick(panel, "cancel");
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "ExtendScript Init" }).click();
      await typeScript(p, "var kept = 3;");
      await p.getByRole("button", { name: "Load…" }).click();
      await answeredWith(panel, p, "var kept = 3;");
      expect(await p.locator('[data-part="notice"]').count()).toBe(0);
    });
  });

  it("a failed load keeps the draft and shows the message (negative)", async ({ panel }) => {
    await pick(panel, "error");
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "ExtendScript Init" }).click();
      await typeScript(p, "var kept = 4;");
      await p.getByRole("button", { name: "Load…" }).click();
      await answeredWith(panel, p, "var kept = 4;");
      await expect
        .poll(() => p.locator('[data-part="notice"]').textContent())
        .toBe("Could not load the file: mock failure");
    });
  });

  it("Save sends the script out and keeps the draft", async ({ panel }) => {
    await pick(panel, undefined);
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "ExtendScript Init" }).click();
      await typeScript(p, "var saved = 5;");
      await p.getByRole("button", { name: "Save…" }).click();
      await answeredWith(panel, p, "var saved = 5;");
    });
    const saved = await panel.page.evaluate(
      () => (window as unknown as { __cc3MockSaved?: string }).__cc3MockSaved,
    );
    expect(saved).toBe("var saved = 5;");
  });
});
