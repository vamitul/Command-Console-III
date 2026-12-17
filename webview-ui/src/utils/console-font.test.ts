import { describe, expect, it } from "vite-plus/test";
import { consoleFontStyle } from "./console-font";

describe("consoleFontStyle", () => {
  const font = (s: Parameters<typeof consoleFontStyle>[0]) =>
    (consoleFontStyle(s) as Record<string, string>)["--font-mono"];

  it("names the chosen family first, over the monospace fallbacks", () => {
    expect(font({ consoleFont: "jetbrains-mono" })).toBe(
      '"jetbrains-mono", ui-monospace, SFMono-Regular, monospace',
    );
    expect(font({ consoleFont: "fira-code" })).toMatch(/^"fira-code", /);
  });

  it("a missing or unknown font is Source Code Pro (negative)", () => {
    expect(font({})).toMatch(/^"source-code-pro", /);
    expect(font({ consoleFont: "comic-mono" as never })).toMatch(/^"source-code-pro", /);
  });

  const spacing = (s: Parameters<typeof consoleFontStyle>[0]) =>
    (consoleFontStyle(s) as Record<string, string | undefined>)["--console-letter-spacing"];

  it("ligatures show only when the setting is true and the font has them, with letter-spacing 0", () => {
    for (const consoleFont of ["jetbrains-mono", "fira-code"] as const) {
      expect(consoleFontStyle({ consoleFont, ligatures: true }).fontVariantLigatures).toBe(
        "normal",
      );
      expect(spacing({ consoleFont, ligatures: true })).toBe("0");
      expect(consoleFontStyle({ consoleFont, ligatures: false }).fontVariantLigatures).toBe("none");
      expect(spacing({ consoleFont, ligatures: false })).toBeUndefined();
    }
    expect(consoleFontStyle({}).fontVariantLigatures).toBe("none");
  });

  it("Source Code Pro, which has none, keeps its spacing with the switch on (negative)", () => {
    expect(
      consoleFontStyle({ consoleFont: "source-code-pro", ligatures: true }).fontVariantLigatures,
    ).toBe("none");
    expect(spacing({ consoleFont: "source-code-pro", ligatures: true })).toBeUndefined();
  });
});
