// In the harness the dialog is an iframe overlay answered by the mock host; in the real panel
// InDesign's own modal with its own webview. Every test leaves it closed
// (Panel.withPreferences cancels what is still up) and puts the font size back.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";

const otherSize = (was: number) => (was === 18 ? 19 : 18);

describe("OK and Cancel", () => {
  it("OK reaches the console: the font size changes", async ({ panel }) => {
    const was = await panel.fontSize();
    const want = otherSize(was);
    try {
      await panel.withPreferences(async (p) => {
        await p.getByRole("button", { name: "General" }).click();
        const input = p.getByLabel("Font size", { exact: true });
        await input.fill(String(want));
        await input.press("Tab");
        expect(await panel.fontSize()).toBe(was);
        await p.getByRole("button", { name: "OK" }).click();
        await panel.waitPreferencesClosed();
      });
      await expect.poll(() => panel.fontSize()).toBe(want);
    } finally {
      await panel.withPreferences(async (p) => {
        await p.getByRole("button", { name: "General" }).click();
        const input = p.getByLabel("Font size", { exact: true });
        await input.fill(String(was));
        await input.press("Tab");
        await p.getByRole("button", { name: "OK" }).click();
        await panel.waitPreferencesClosed();
      });
    }
    await expect.poll(() => panel.fontSize()).toBe(was);
  });

  it("Cancel leaves the console as it was (negative)", async ({ panel }) => {
    const was = await panel.fontSize();
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "General" }).click();
      const input = p.getByLabel("Font size", { exact: true });
      await input.fill(String(otherSize(was)));
      await input.press("Tab");
      await p.getByRole("button", { name: "Cancel" }).click();
      await panel.waitPreferencesClosed();
    });
    expect(await panel.fontSize()).toBe(was);
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "General" }).click();
      expect(await p.getByLabel("Font size", { exact: true }).inputValue()).toBe(String(was));
    });
  });

  it("Esc closes it and changes nothing (negative)", async ({ panel }) => {
    const was = await panel.fontSize();
    await panel.withPreferences(async (p) => {
      // A draft in a field: the first Esc only drops the draft, the dialog stays up.
      await p.getByRole("button", { name: "General" }).click();
      const input = p.getByLabel("Font size", { exact: true });
      await input.fill(String(otherSize(was)));
      await input.press("Escape");
      expect(await input.inputValue()).toBe(String(was));
      expect(await panel.preferencesOpen()).toBe(true);
      await input.press("Escape");
      await panel.waitPreferencesClosed();
    });
    expect(await panel.fontSize()).toBe(was);
  });

  it("a second request while it is open opens no second dialog", async ({ panel }) => {
    await panel.withPreferences(async (p) => {
      // A dispatched click: in the harness the overlay covers the gear, in InDesign the modal blocks it.
      await panel.gear.dispatchEvent("click");
      await panel.page.waitForTimeout(500);
      expect(await panel.preferencesCount()).toBe(1);
      await p.getByRole("button", { name: "Cancel" }).click();
      await panel.waitPreferencesClosed();
    });
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "OK" }).waitFor();
    });
  });

  it("reopens on the page it was left on", async ({ panel }) => {
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "UXP Init" }).click();
      await p.getByRole("button", { name: "Cancel" }).click();
      await panel.waitPreferencesClosed();
    });
    await panel.withPreferences(async (p) => {
      await p.getByLabel(/UXP init script/).waitFor();
      await p.getByRole("button", { name: "General" }).click();
    });
  });
});
