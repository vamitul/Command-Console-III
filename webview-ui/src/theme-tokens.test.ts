import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import {
  contrast,
  over,
  PAIRS,
  palette,
  parseThemeCss,
  shortfalls,
  THEMES,
  type Pair,
  type Shortfall,
  type ThemeCss,
} from "./theme-css";

/**
 * A `[data-theme]` block overrides only the colours it names. A token missing from one block keeps
 * the base value in that theme, and nothing warns. So every colour token the UI uses must
 * be in all four blocks, and components use only tokens.
 */

const SRC = path.dirname(fileURLToPath(import.meta.url));

// Tailwind's default palette: a class naming one is a hardcoded colour.
const PALETTE = new Set(
  (
    "red orange amber yellow lime green emerald teal cyan sky blue indigo violet purple " +
    "fuchsia pink rose slate gray zinc neutral stone mauve olive mist taupe"
  ).split(" "),
);
const PALETTE_BARE = new Set(["white", "black"]);
const SHADE = /^([a-z][a-z0-9-]*?)-(50|[1-9]00|950)$/;
// Utilities that take a colour. Anything else (`text-sm`, `border-2`) is not one.
const COLOUR_UTILITY =
  /(?<![\w-])(?:bg|text|border(?:-[xytrblse])?|ring(?:-offset)?|outline|fill|stroke|divide|accent|caret|decoration|shadow|from|via|to)-([a-z][\w-]*?)(?:\/\d+)?(?![\w-])/g;
const VAR_TOKEN = /--color-([a-z0-9-]+)/g;

/**
 * Each theme's panel differs, so a token gets its own value in each theme. One that must
 * be shared is listed here with the reason.
 */
const ALLOW_IDENTICAL: Record<string, string> = {
  "on-accent-500":
    "text on the solid accent fill: white is the only value that clears 4.5:1 on every theme's accent-600 and hover fill (CC3-A08 holds the ratios)",
};

function identicalTokens(theme: ThemeCss, allow: Record<string, string>): string[] {
  const out: string[] = [];
  for (const token of theme.tokens) {
    const vals = THEMES.map((t) => theme.values.get(t)?.get(token));
    if (vals.some((v) => v === undefined)) continue; // not defined per theme: CC3-R12's job
    if (new Set(vals).size === 1 && !(token in allow)) out.push(token);
  }
  return out;
}

interface Violation {
  file: string;
  what: string;
}

/**
 * Reports a colour token missing from any of the four blocks, and a palette class
 * (CC3-R13).
 */
function checkTokens(theme: ThemeCss, sources: Record<string, string>): Violation[] {
  const out: Violation[] = [];
  const used = new Map<string, string>();
  const use = (token: string, file: string) => {
    if (!used.has(token)) used.set(token, file);
  };
  for (const [file, text] of Object.entries(sources)) {
    for (const m of text.matchAll(VAR_TOKEN)) use(m[1], file);
    for (const m of text.matchAll(COLOUR_UTILITY)) {
      const name = m[1];
      if (theme.tokens.has(name)) {
        use(name, file);
        continue;
      }
      const shade = SHADE.exec(name);
      if (PALETTE_BARE.has(name) || (shade && PALETTE.has(shade[1])))
        out.push({ file, what: `\`${m[0]}\` is a Tailwind palette colour, not a token` });
      else if (shade) out.push({ file, what: `\`${m[0]}\` names no @theme token` });
    }
  }
  for (const [token, file] of used) {
    if (!theme.tokens.has(token)) {
      out.push({ file, what: `--color-${token} is not an @theme token` });
      continue;
    }
    const missing = THEMES.filter((t) => !theme.themes.get(t)?.has(token));
    if (missing.length)
      out.push({
        file,
        what: `--color-${token} is not defined in [data-theme] ${missing.join(", ")}`,
      });
  }
  return out;
}

const HEX = /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const COLOUR_FN = /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/g;
const STYLE_COLOUR =
  /\b(?:color|background|backgroundColor|borderColor|outlineColor|fill|stroke)\s*:\s*["'`]([a-zA-Z]+)["'`]/g;
const COLOUR_KEYWORDS = new Set([
  "transparent",
  "currentColor",
  "currentcolor",
  "inherit",
  "none",
  "initial",
  "unset",
]);

function checkHardcoded(sources: Record<string, string>): Violation[] {
  const out: Violation[] = [];
  for (const [file, text] of Object.entries(sources)) {
    for (const m of text.matchAll(HEX)) out.push({ file, what: `hardcoded ${m[0]}` });
    for (const m of text.matchAll(COLOUR_FN)) out.push({ file, what: `hardcoded ${m[0]}…)` });
    for (const m of text.matchAll(STYLE_COLOUR))
      if (!COLOUR_KEYWORDS.has(m[1])) out.push({ file, what: `named colour "${m[1]}"` });
  }
  return out;
}

function readSources(filter: (rel: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rel of fs.readdirSync(SRC, { recursive: true }) as string[]) {
    const file = rel.replace(/\\/g, "/");
    // theme-css.ts is support for these tests: it names tokens as data.
    if (!/\.(ts|tsx)$/.test(file) || /\.test\.tsx?$/.test(file) || file === "theme-css.ts")
      continue;
    if (!filter(file)) continue;
    out[file] = fs.readFileSync(path.join(SRC, rel), "utf8");
  }
  return out;
}

const CSS = parseThemeCss(fs.readFileSync(path.join(SRC, "index.css"), "utf8"));
// src/dev/ is the browser harness and never ships. Its tokens must still be defined, but
// its own hardcoded colours are allowed.
const ALL = readSources(() => true);
const SHIPPED = readSources((f) => !f.startsWith("dev/"));

describe("theme tokens", () => {
  it("index.css has the four theme blocks", () => {
    expect([...CSS.themes.keys()].sort()).toEqual([...THEMES].sort());
    expect(CSS.tokens.size).toBeGreaterThan(0);
  });

  it("every colour token the UI uses is defined in all four [data-theme] blocks", () => {
    expect(checkTokens(CSS, { ...ALL, "index.css": CSS.rules })).toEqual([]);
  });

  it("sees the tokens in use: classes, variants, opacity suffixes, var() in TSX and CSS", () => {
    // No theme here defines any token, so each one the scan finds is reported. This proves that the
    // scan finds them.
    const probe: ThemeCss = { ...CSS, themes: new Map(THEMES.map((t) => [t, new Set<string>()])) };
    const hits = checkTokens(probe, { ...ALL, "index.css": CSS.rules }).map((v) => v.what);
    for (const token of ["accent-600", "text-700", "engine-es-500", "value-string", "border-500"])
      expect(hits.join("\n")).toContain(`--color-${token} `);
  });

  const synthetic = parseThemeCss(`
    @theme { --color-ok-500: #111; --color-darkonly-500: #222; --text-sm: 1px; }
    @layer base {
      [data-theme="darkest"] { --color-ok-500: #111; --color-darkonly-500: #222; }
      [data-theme="dark"] { --color-ok-500: #111; }
      [data-theme="light"] { --color-ok-500: #eee; }
      [data-theme="lightest"] { --color-ok-500: #fff; }
      body { color: var(--color-darkonly-500); }
    }`);

  it("flags a token defined only in the dark theme blocks, wherever it is used", () => {
    for (const source of [
      'className="bg-darkonly-500"',
      'className="hover:text-darkonly-500"',
      'className="border-l-darkonly-500/40"',
      'style={{ color: "var(--color-darkonly-500)" }}',
    ]) {
      expect(checkTokens(synthetic, { "x.tsx": source }), source).toEqual([
        {
          file: "x.tsx",
          what: "--color-darkonly-500 is not defined in [data-theme] dark, light, lightest",
        },
      ]);
    }
    expect(checkTokens(synthetic, { "index.css": synthetic.rules })).toHaveLength(1);
  });

  it("flags a shade that is no token at all (CC3-F10's background-600)", () => {
    expect(checkTokens(synthetic, { "x.tsx": 'className="bg-background-600"' })).toEqual([
      { file: "x.tsx", what: "`bg-background-600` names no @theme token" },
    ]);
    expect(checkTokens(synthetic, { "x.tsx": "var(--color-nothing-500)" })).toHaveLength(1);
  });

  it("accepts a token in all four, and the standard non-colour utilities", () => {
    const source =
      'className="bg-ok-500 hover:text-ok-500/15 bg-transparent bg-current text-sm text-2xs ' +
      "text-left border border-2 border-b border-t-0 border-solid ring-2 ring-offset-2 " +
      'outline-none shadow-md divide-y from-0 to-50% accent-auto bg-clip-text text-ellipsis"' +
      " // the ternary: a ? b : c, a comment on accent-300/400";
    expect(checkTokens(synthetic, { "x.tsx": source })).toEqual([]);
  });

  it("flags a Tailwind palette colour as hardcoded", () => {
    for (const cls of ["text-white", "bg-black", "text-red-500", "hover:bg-slate-900/50"]) {
      expect(checkTokens(synthetic, { "x.tsx": `className="${cls}"` }), cls).toHaveLength(1);
    }
  });
});

/**
 * Tailwind generates CSS only for class names written out whole in the source. One assembled at
 * runtime (`text-${x}`, `bg-${y}/10`) gets none, and the colour silently disappears.
 */
const BUILT_CLASS = /(?<![\w-])(?:bg|text|border|ring|outline|fill|stroke|decoration)-\$\{/g;

function builtClasses(sources: Record<string, string>): Violation[] {
  const out: Violation[] = [];
  for (const [file, text] of Object.entries(sources))
    for (const m of text.matchAll(BUILT_CLASS)) out.push({ file, what: `built class ${m[0]}…}` });
  return out;
}

describe("colour classes are written out whole", () => {
  it("no colour class is assembled at runtime", () => {
    expect(builtClasses(ALL)).toEqual([]);
  });

  it("negative control: flags a class built from a variable, not a whole one", () => {
    const src = {
      "x.tsx": 'const a = `text-${c}`; const b = `bg-${c}/10`; const ok = "text-value-file";',
    };
    expect(builtClasses(src).map((v) => v.what)).toEqual([
      "built class text-${…}",
      "built class bg-${…}",
    ]);
  });
});

describe("every token has its own value per theme", () => {
  it("no token holds one value in all four blocks, except the allow-list", () => {
    expect(identicalTokens(CSS, ALLOW_IDENTICAL)).toEqual([]);
  });

  it("every allow-list entry has a reason and still names an identical token", () => {
    for (const [token, reason] of Object.entries(ALLOW_IDENTICAL)) {
      expect(reason.length, token).toBeGreaterThan(20);
      expect(identicalTokens(CSS, {}), token).toContain(token);
    }
  });

  const same = (v: string) =>
    THEMES.map(
      (t) =>
        `[data-theme="${t}"] { --color-a-500: ${v}; --color-b-500: ${t === "dark" ? "#111" : "#222"}; }`,
    ).join(" ");
  const synthetic = parseThemeCss(
    `@theme { --color-a-500: #fff; --color-b-500: #fff; } @layer base { ${same("#FFF")} }`,
  );

  it("negative control: flags a token identical in all four blocks (case-insensitively)", () => {
    expect(identicalTokens(synthetic, {})).toEqual(["a-500"]);
  });

  it("negative control: the allow-list exempts exactly what it names", () => {
    expect(identicalTokens(synthetic, { "a-500": "because" })).toEqual([]);
    expect(identicalTokens(synthetic, { "zz-500": "because" })).toEqual(["a-500"]);
  });
});

describe("no hardcoded colours in the panel's source", () => {
  it("no hex, rgb()/hsl() or named colour outside the tokens", () => {
    expect(checkHardcoded(SHIPPED)).toEqual([]);
  });

  it("flags hex, colour functions, arbitrary values and named colours", () => {
    for (const source of [
      'style={{ color: "#fff" }}',
      'className="bg-[#123456]"',
      "background: '#0008'",
      'color: "rgb(1, 2, 3)"',
      'backgroundColor: "hsla(0, 0%, 0%, 0.5)"',
      'color: "red"',
      "borderColor: 'white'",
    ]) {
      expect(checkHardcoded({ "x.tsx": source }), source).toHaveLength(1);
    }
  });

  it("accepts tokens, colour-mix over tokens, keywords and ids", () => {
    const source = [
      'color: "var(--color-text-500)"',
      'backgroundColor: "color-mix(in srgb, var(--color-accent-500) 30%, transparent)"',
      'backgroundColor: "transparent"',
      'color: "inherit"',
      'document.querySelector("#root")',
      "// see issue #8",
      "&#8230;",
    ].join("\n");
    expect(checkHardcoded({ "x.tsx": source })).toEqual([]);
  });
});

describe("contrast clears CC3-D28's floors in every theme and mode", () => {
  const fmt = (s: Shortfall) =>
    `${s.theme}/${s.mode}: ${s.fg} on ${s.bg} is ${s.ratio}, floor ${s.floor} (${s.where})`;

  it("each theme has its high-contrast block, naming only @theme tokens", () => {
    expect([...CSS.high.keys()].sort()).toEqual([...THEMES].sort());
    for (const [theme, values] of CSS.high)
      for (const token of values.keys()) expect(CSS.tokens, `${theme}: ${token}`).toContain(token);
  });

  it("every pair in the table clears its floor", () => {
    expect(shortfalls(CSS).map(fmt)).toEqual([]);
  });

  it("the muted ramp descends: text-500, -600, -700 each read at least as strong as the next", () => {
    for (const theme of THEMES)
      for (const mode of ["normal", "high"] as const) {
        const c = palette(CSS, theme, mode);
        const on = (t: string) => contrast(c.get(t)!, c.get("panel-background-500")!);
        expect(on("text-500"), `${theme}/${mode}`).toBeGreaterThanOrEqual(on("text-600"));
        expect(on("text-600"), `${theme}/${mode}`).toBeGreaterThanOrEqual(on("text-700"));
      }
  });

  it("high contrast never lowers a token's contrast against the panel (CC3-F83's regression)", () => {
    for (const theme of THEMES) {
      const normal = palette(CSS, theme, "normal");
      const high = palette(CSS, theme, "high");
      const panel = normal.get("panel-background-500")!;
      for (const token of CSS.high.get(theme)!.keys()) {
        if (token === "widget-border-500" || token === "border-800") continue; // edges: own check
        const was = contrast(normal.get(token)!, panel);
        expect(contrast(high.get(token)!, panel), `${theme}: ${token}`).toBeGreaterThanOrEqual(was);
      }
    }
  });

  it("the table covers what the UI colours text with", () => {
    const fgs = new Set(PAIRS.map((p) => p.fg));
    for (const token of [
      "text-600",
      "error-500",
      "value-string",
      "engine-es-500",
      "syntax-comment",
    ])
      expect(fgs).toContain(token);
  });

  it("negative control: the WCAG maths", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#535353", "#535353")).toBe(1);
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    expect(over("#ffffff", 0.1, "#000000")).toBe("#1a1a1a");
  });

  const synthetic = (dark: string, high = "") =>
    parseThemeCss(`
      @theme { --color-panel-background-500: #000000; --color-value-x: #000000; }
      @layer base {
        [data-theme="dark"] { --color-panel-background-500: #535353; --color-value-x: ${dark}; }
        [data-theme="dark"][data-contrast="high"] { ${high} }
      }`);
  const table: Pair[] = [
    { fg: "value-x", bgs: ["panel", "value-x@0.1"], kind: "type", where: "x" },
  ];

  it("negative control: the parser keeps a theme's high block apart from the theme block", () => {
    const css = synthetic("#ffffff", "--color-value-x: #eeeeee;");
    expect(css.values.get("dark")!.get("value-x")).toBe("#ffffff");
    expect(css.high.get("dark")!.get("value-x")).toBe("#eeeeee");
    expect(palette(css, "dark", "high").get("value-x")).toBe("#eeeeee");
  });

  it("negative control: flags a type colour under 4 on the panel, and on its own tint", () => {
    // #9980ff on #535353 is 2.52.
    const found = shortfalls(synthetic("#9980ff"), table);
    expect(found.filter((s) => s.mode === "normal").map((s) => s.bg)).toEqual([
      "panel",
      "value-x@0.1",
    ]);
  });

  it("negative control: type colours take 4 in normal mode and 4.5 in high", () => {
    // #c0c0c0 on #535353 is 4.23, between the two floors.
    const found = shortfalls(synthetic("#c0c0c0"), [{ ...table[0], bgs: ["panel"] }]);
    expect(found.map((s) => `${s.mode} ${s.floor}`)).toEqual(["high 4.5"]);
  });
});
