/**
 * Reads index.css's colour tokens for the theme tests and the contrast tests
 * (CC3-D28). Nothing in the panel imports it.
 */

export const THEMES = ["darkest", "dark", "light", "lightest"] as const;
export type Theme = (typeof THEMES)[number];

export const stripCssComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

export function blockAt(css: string, from: number): { body: string; end: number } {
  const open = css.indexOf("{", from);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return { body: css.slice(open + 1, i), end: i + 1 };
  }
  throw new Error("unbalanced braces in index.css");
}

export const definedIn = (body: string) =>
  new Set([...body.matchAll(/--color-([a-z0-9-]+)\s*:/g)].map((m) => m[1]));

export const valuesIn = (body: string) =>
  new Map(
    [...body.matchAll(/--color-([a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [
      m[1],
      m[2].trim().toLowerCase(),
    ]),
  );

export interface ThemeCss {
  tokens: Set<string>;
  base: Map<string, string>;
  themes: Map<string, Set<string>>;
  values: Map<string, Map<string, string>>;
  /** Each theme's high-contrast block. */
  high: Map<string, Map<string, string>>;
  /** What is left of index.css without `@theme` and the theme blocks. */
  rules: string;
}

const HIGH_BLOCK = /\[data-theme="([\w-]+)"\]\[data-contrast="high"\]\s*\{/;
const THEME_BLOCK = /\[data-theme="([\w-]+)"\]\s*\{/;

export function parseThemeCss(raw: string): ThemeCss {
  let css = stripCssComments(raw);
  const at = css.indexOf("@theme");
  if (at < 0) throw new Error("no @theme block");
  const theme = blockAt(css, at);
  const tokens = definedIn(theme.body);
  const base = valuesIn(theme.body);
  css = css.slice(0, at) + css.slice(theme.end);
  const take = (re: RegExp, each: (name: string, body: string) => void) => {
    for (;;) {
      const m = re.exec(css);
      if (!m) break;
      const block = blockAt(css, m.index);
      each(m[1], block.body);
      css = css.slice(0, m.index) + css.slice(block.end);
    }
  };
  const high = new Map<string, Map<string, string>>();
  take(HIGH_BLOCK, (name, body) => high.set(name, valuesIn(body)));
  const themes = new Map<string, Set<string>>();
  const values = new Map<string, Map<string, string>>();
  take(THEME_BLOCK, (name, body) => {
    themes.set(name, definedIn(body));
    values.set(name, valuesIn(body));
  });
  return { tokens, base, themes, values, high, rules: css };
}

export type Rgb = [number, number, number];

export function rgb(hex: string): Rgb {
  const h = hex.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`not a #rrggbb colour: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

export const toHex = (c: Rgb) =>
  "#" +
  c
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");

/** `top` at `alpha` over the opaque `under`, as Tailwind shows `bg-x/10`. */
export const over = (top: string, alpha: number, under: string) =>
  toHex(rgb(top).map((v, i) => v * alpha + rgb(under)[i] * (1 - alpha)) as Rgb);

export function luminance(hex: string): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb(hex).map(f);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * - text: plain and muted text.
 * - alert: errors and warnings.
 * - type: the colours that tell types, engines and states apart.
 * - ui: focus, caret and component edges (WCAG 1.4.11).
 * - edge: field borders.
 * - decor: glyphs that only decorate, such as the result arrow.
 */
export type Kind = "text" | "alert" | "type" | "ui" | "edge" | "decor";
export type Mode = "normal" | "high";

/** The lowest contrast ratio allowed for each kind. 0 is not checked. */
export const FLOOR: Record<Mode, Record<Kind, number>> = {
  normal: { text: 4.5, alert: 4.5, type: 4, ui: 3, edge: 0, decor: 3 },
  high: { text: 4.5, alert: 4.5, type: 4.5, ui: 3, edge: 3, decor: 3 },
};

const SURFACE: Record<string, string> = {
  panel: "panel-background-500",
  chrome: "widget-background-600",
  field: "widget-background-500",
  // A clickable entry in the output, such as a tree's opener.
  button: "widget-background-500",
  selected: "selected-500",
  "log-row": "log-row-500",
  "warn-row": "warn-row-500",
  "error-row": "error-row-500",
};

const LOG_ROWS = ["log-row", "warn-row", "error-row"];
const VALUE_BGS = ["panel", "selected", "button", ...LOG_ROWS];

export interface Pair {
  fg: string;
  /**
   * Each is a surface name, a token, `token@alpha` (over the panel, as `bg-token/10` is) or
   * `token@alpha/surface` (over that surface).
   */
  bgs: string[];
  kind: Kind;
  where: string;
}

const VALUES = [
  "string",
  "number",
  "boolean",
  "bigint",
  "symbol",
  "regexp",
  "null",
  "undefined",
  "date",
  "function",
  "enum",
  "native",
  "collection",
  "array",
  "object",
  "map",
  "set",
  "promise",
  "file",
  "folder",
  "xml",
  "unitvalue",
  "reflinfo",
  "ukn",
  "ntd",
  "instance",
  "reflection",
  "polyfill",
];
// The kinds shown as a chip on their own colour at 10% (TYPE_TINT in ValueTree).
const TINTED = new Set([
  "native",
  "collection",
  "map",
  "set",
  "object",
  "promise",
  "instance",
  "file",
  "folder",
  "xml",
  "unitvalue",
  "reflection",
  "reflinfo",
]);
// The kinds whose letter in the Inspector is on its own colour at 10% (KIND_TAG in types.tsx).
const BADGED = new Set(["native", "collection", "enum"]);
const SYNTAX = [
  "comment",
  "string",
  "number",
  "constant",
  "keyword",
  "object",
  "function",
  "parameter",
  "bracket-1",
  "bracket-2",
  "bracket-3",
];

export const PAIRS: Pair[] = [
  {
    fg: "text-500",
    bgs: ["panel", "chrome", "field", "selected", "log-row"],
    kind: "text",
    where: "body text, values, log lines",
  },
  {
    fg: "text-600",
    bgs: ["panel", "chrome", "field", "selected"],
    kind: "text",
    where: "input echo, labels, names",
  },
  {
    fg: "text-700",
    bgs: ["panel", "chrome", "selected", "button"],
    kind: "text",
    where: "help, counts, hints, a tree's chevron",
  },
  { fg: "text-800", bgs: ["panel"], kind: "decor", where: "the result arrow" },
  {
    fg: "on-accent-500",
    bgs: ["accent-600", "accent-hover-600"],
    kind: "text",
    where: "the Run button",
  },
  { fg: "syntax-text", bgs: ["field"], kind: "text", where: "code in the input" },
  { fg: "error-500", bgs: ["panel", "error-row"], kind: "alert", where: "errors" },
  { fg: "error-600", bgs: ["error-row"], kind: "alert", where: "an error's line and stack" },
  { fg: "warn-500", bgs: ["panel", "warn-row"], kind: "alert", where: "warnings" },
  {
    fg: "accent-300",
    bgs: ["panel", "selected", "button", ...LOG_ROWS],
    kind: "type",
    where: "property names, info logs",
  },
  {
    fg: "accent-400",
    bgs: ["panel", "chrome", "selected"],
    kind: "type",
    where: "pressed tools, the active filter",
  },
  { fg: "accent-500", bgs: ["chrome"], kind: "type", where: "code in a toast" },
  { fg: "accent-500", bgs: ["panel", "chrome", "field"], kind: "ui", where: "focus border, caret" },
  {
    fg: "engine-es-500",
    bgs: ["panel", "engine-button-500"],
    kind: "type",
    where: "the ES tag and engine button",
  },
  {
    fg: "engine-uxp-500",
    bgs: ["panel", "engine-button-500"],
    kind: "type",
    where: "the UXP tag and engine button",
  },
  { fg: "widget-border-500", bgs: ["chrome", "field"], kind: "edge", where: "a field's border" },
  ...VALUES.map((v) => ({
    fg: `value-${v}`,
    bgs: [
      ...VALUE_BGS,
      ...(TINTED.has(v) ? [`value-${v}@0.1`, `value-${v}@0.1/button`] : []),
      ...(BADGED.has(v) ? [`value-${v}@0.1`, `value-${v}@0.1/selected`] : []),
    ],
    kind: "type" as Kind,
    where: `a ${v} value`,
  })),
  ...SYNTAX.map((s) => ({
    fg: `syntax-${s}`,
    bgs: ["field"],
    kind: "type" as Kind,
    where: `code: ${s}`,
  })),
];

export function palette(css: ThemeCss, theme: string, mode: Mode): Map<string, string> {
  return new Map([
    ...css.base,
    ...(css.values.get(theme) ?? []),
    ...(mode === "high" ? (css.high.get(theme) ?? []) : []),
  ]);
}

export function background(spec: string, colours: Map<string, string>): string {
  const get = (token: string) => {
    const v = colours.get(token);
    if (!v) throw new Error(`no --color-${token}`);
    return v;
  };
  const [token, tint] = spec.split("@");
  const name = SURFACE[token] ?? token;
  if (tint === undefined) return get(name);
  const [alpha, under = "panel"] = tint.split("/");
  return over(get(name), Number(alpha), get(SURFACE[under] ?? under));
}

export interface Shortfall {
  theme: string;
  mode: Mode;
  fg: string;
  bg: string;
  ratio: number;
  floor: number;
  where: string;
}

export function shortfalls(css: ThemeCss, pairs: Pair[] = PAIRS): Shortfall[] {
  const out: Shortfall[] = [];
  for (const theme of css.values.keys())
    for (const mode of ["normal", "high"] as Mode[]) {
      const colours = palette(css, theme, mode);
      for (const p of pairs) {
        const floor = FLOOR[mode][p.kind];
        if (!floor) continue;
        for (const bg of p.bgs) {
          const ratio = contrast(colours.get(p.fg) ?? "", background(bg, colours));
          if (ratio < floor)
            out.push({
              theme,
              mode,
              fg: p.fg,
              bg,
              ratio: Math.round(ratio * 100) / 100,
              floor,
              where: p.where,
            });
        }
      }
    }
  return out;
}
