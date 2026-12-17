// Harness only. The mock host's init scripts stand for the host's files;
// `window.__cc3MockInitFile` is an edit made in another editor. The real panel's check, on a
// scratch folder, is test/panel/init-files.test.ts.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

const outside = (panel: Panel, engine: "extendscript" | "uxp", text: string) =>
  panel.page.evaluate(
    ([e, t]) =>
      (
        window as unknown as { __cc3MockInitFile(engine: string, text: string): void }
      ).__cc3MockInitFile(e, t),
    [engine, text] as const,
  );

describe("the init editors load and save the files", () => {
  it("an init file edited in another editor is what the next dialog opens on", async ({
    panel,
  }) => {
    await outside(panel, "extendscript", "var fromEditor = 1;");
    await outside(panel, "uxp", "const fromEditor = 2;");
    expect(await panel.initScript("es")).toBe("var fromEditor = 1;");
    expect(await panel.initScript("uxp")).toBe("const fromEditor = 2;");
  });

  it("a script changed in the dialog and OK is saved", async ({ panel }) => {
    await outside(panel, "uxp", "");
    await panel.setInitScript("uxp", "const saved = 3;");
    expect(await panel.initScript("uxp")).toBe("const saved = 3;");
  });

  it("OK with the script untouched keeps an edit made outside while the dialog was open (negative)", async ({
    panel,
  }) => {
    await outside(panel, "extendscript", "var before = 1;");
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "General" }).click();
      await outside(panel, "extendscript", "var editedMeanwhile = 1;");
      await p.getByRole("button", { name: "OK" }).click();
      await panel.waitPreferencesClosed();
    });
    expect(await panel.initScript("es")).toBe("var editedMeanwhile = 1;");
  });

  it("Cancel saves nothing (negative)", async ({ panel }) => {
    await outside(panel, "extendscript", "var kept = 1;");
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "ExtendScript Init" }).click();
      const editor = p.getByLabel(/ExtendScript init script/);
      await editor.click();
      await editor.press("Control+A");
      await editor.pressSequentially("var dropped = 1;");
      await p.getByRole("button", { name: "Cancel" }).click();
      await panel.waitPreferencesClosed();
    });
    expect(await panel.initScript("es")).toBe("var kept = 1;");
  });
});
