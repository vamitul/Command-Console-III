import type { HelpText, Supplement } from "../../types/dictionary";

/**
 * Splits a help text into its description and what InDesign appends to it: notes, type clauses,
 * grammars, original descriptions and parentheticals. This is done when the dictionary is
 * built, so the page only draws the result.
 *
 * The repairs never reword. Only prose goes through fixProse: type clauses, grammars, ranges and
 * limits are left as written.
 */

const LABELS: [RegExp, Supplement["kind"]][] = [
  [/^(Notes?):\s*/, "note"],
  [/^(Can also accept|Can accept|Can return):\s*/, "types"],
  [/^(Legal (?:dimensions )?specifications):\s*/, "grammar"],
  [/^(Original Description):\s*/, "original"],
];

/**
 * A supplement starts where a sentence or a parenthetical ends, with or without a space: some texts
 * say `shapes.Note:`.
 */
const START =
  /(?:^|(?<=[.!?)])\s*)(?=Notes?:|Can (?:also )?(?:accept|return):|Legal (?:dimensions )?specifications:|Original Description:|\((?:Range|Limit|To|For)\b)/g;

/** `(Optional)` stands only at the end of a help text, with or without a full stop before it. */
const OPTIONAL = /\s*\(Optional\)[.,;:]?$/i;

/**
 * Typos in InDesign's dictionary. This is a list and not any repeated word, because "Long Long
 * Integer" is a type's name.
 */
const DOUBLED = /\b(the|a|an|and|or|not|when|text|page|of|to|is|in) +\1\b/gi;

export function tidyHelp(text: string): string {
  return text
    .replace(/[ \t ﻿]+/g, " ")
    .replace(/ *\r?\n */g, "\n")
    .replace(/\.(?: \.)+/g, ".")
    .replace(/ ([.,])(?=\s|$)/g, "$1")
    .replace(DOUBLED, "$1")
    .trim();
}

/**
 * `iOS` and `en_KoreanLocale` are names and keep their case. A stray closing bracket at the end
 * (`100.)`) is dropped.
 */
export function fixProse(text: string): string {
  let t = text.trim();
  if (!t) return t;
  if (/^[a-z][a-z-]*(?=[\s,.;:)]|$)/.test(t)) t = t[0].toUpperCase() + t.slice(1);
  const open = (t.match(/\(/g) ?? []).length;
  const close = (t.match(/\)/g) ?? []).length;
  if (close > open && t.endsWith(".)")) t = t.slice(0, -1);
  t = t.replace(/[,;]$/, ".");
  if (!/[.!?]$/.test(t)) t += ".";
  return t;
}

function asides(segment: string): Supplement[] {
  const out: Supplement[] = [];
  let rest = segment;
  // A parenthetical may be followed by another (`(Range: 0 to 100) (For …)`) or by words.
  while (rest.startsWith("(")) {
    let depth = 0;
    let end = -1;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "(") depth++;
      else if (rest[i] === ")" && --depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0) break;
    const inner = rest.slice(1, end).trim();
    rest = rest.slice(end + 1).trim();
    const m = /^(Range|Limit):\s*/.exec(inner);
    if (m) out.push({ kind: "aside", label: m[1], text: inner.slice(m[0].length) });
    else out.push({ kind: "aside", text: fixProse(inner) });
  }
  // Words after the brackets are an aside of their own (`(Range: 4 to 256) Valid only when …`). A lone
  // full stop (`(Range: 1 to 5).`) is dropped.
  if (rest && !/^[.,;:]+$/.test(rest)) out.push({ kind: "aside", text: fixProse(rest) });
  return out;
}

function supplements(segment: string): Supplement[] {
  for (const [re, kind] of LABELS) {
    const m = re.exec(segment);
    if (!m) continue;
    const text = segment.slice(m[0].length);
    return [
      { kind, label: m[1], text: kind === "note" || kind === "original" ? fixProse(text) : text },
    ];
  }
  return asides(segment);
}

export function splitHelp(help: string): { body: string; supplements: Supplement[] } {
  const tidy = tidyHelp(help);
  const optional = OPTIONAL.test(tidy);
  const text = optional ? tidy.replace(OPTIONAL, "") : tidy;
  const starts = [...text.matchAll(START)].map(
    (m) => m.index + (m[0].length - m[0].trimStart().length),
  );
  const body = fixProse(text.slice(0, starts.length ? starts[0] : text.length));
  const out: Supplement[] = [];
  for (let i = 0; i < starts.length; i++) {
    const segment = text.slice(starts[i], starts[i + 1] ?? text.length).trim();
    if (segment) out.push(...supplements(segment));
  }
  if (optional) out.push({ kind: "optional", text: "(Optional)" });
  return { body, supplements: out.filter((s) => s.text || s.label) };
}

export function helpFields(help: string): HelpText {
  const { body, supplements } = splitHelp(help);
  return supplements.length ? { help: body, supplements } : { help: body };
}
