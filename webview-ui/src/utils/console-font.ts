import type { CSSProperties } from "react";
import { DEFAULT_CONSOLE_FONT, isConsoleFont } from "../../../types/guards";
import type { ConsoleFont, ConsoleSettings } from "../../../types/messages";

/** Whether a font has ligatures to show; Source Code Pro has none (fonts/<id>/README.md). */
export const HAS_LIGATURES: Record<ConsoleFont, boolean> = {
  "source-code-pro": false,
  "jetbrains-mono": true,
  "fira-code": true,
};

/**
 * A missing or unknown font is the default; missing ligatures is off.
 *
 * Chromium draws no ligatures in text with letter-spacing other than 0, and the console's
 * text has some: `.font-mono`'s -1% in the output, the UI font's 2% inherited by the editor. So
 * while a font's ligatures show, its letter-spacing is 0; otherwise it is untouched.
 */
export function consoleFontStyle(
  settings: Partial<Pick<ConsoleSettings, "consoleFont" | "ligatures">>,
): CSSProperties {
  const font = isConsoleFont(settings.consoleFont) ? settings.consoleFont : DEFAULT_CONSOLE_FONT;
  const ligatures = settings.ligatures === true && HAS_LIGATURES[font];
  return {
    "--font-mono": `"${font}", ui-monospace, SFMono-Regular, monospace`,
    "--console-letter-spacing": ligatures ? "0" : undefined,
    fontVariantLigatures: ligatures ? "normal" : "none",
  } as CSSProperties;
}
