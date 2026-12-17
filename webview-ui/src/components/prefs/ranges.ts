import { DEFAULT_SETTINGS, INSPECTOR_FONT_RANGE, MAX_DEPTH_RANGE } from "../../../../types/guards";

interface Range {
  min: number;
  max: number;
  default: number;
}

/** A typed number, as a valid setting in `range`: rounded and clamped; blank or garbage is the default. */
const clampTo =
  (range: Range) =>
  (raw: string): number => {
    const n = Math.round(Number(raw));
    if (raw.trim() === "" || !Number.isFinite(n)) return range.default;
    return Math.min(range.max, Math.max(range.min, n));
  };

/** The bounds of Font size (its default is the settings table's, as the status bar's reset). */
export const FONT_RANGE = { min: 8, max: 24, default: DEFAULT_SETTINGS.fontSize } as const;

export const clampFontSize = clampTo(FONT_RANGE);

export const clampInspectorFontSize = clampTo(INSPECTOR_FONT_RANGE);

export const clampDepth = clampTo(MAX_DEPTH_RANGE);

export const CAP_RANGE = { min: 10, max: 100_000, default: DEFAULT_SETTINGS.maxEntries } as const;

/**
 * Rounded because the host takes only a positive integer: a fractional cap made it drop every later
 * settings save.
 */
export const clampCap = clampTo(CAP_RANGE);
