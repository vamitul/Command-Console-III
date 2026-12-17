export type FormatResult = { ok: true; text: string } | { ok: false; message: string };

export const FORMAT_OPTIONS = {
  parser: "babel",
  // A trailing comma breaks ES3.
  trailingComma: "none",
  // ES3 does not allow an unquoted reserved word as a key.
  quoteProps: "preserve",
  semi: true,
  printWidth: 80,
  tabWidth: 2,
} as const;

let modules: Promise<{
  format: typeof import("prettier/standalone").format;
  plugins: unknown[];
}> | null = null;

/** Prettier is large, so it loads at the first Format and not with the panel. */
function load() {
  modules ??= Promise.all([
    import("prettier/standalone"),
    import("prettier/plugins/babel"),
    import("prettier/plugins/estree"),
  ]).then(([standalone, babel, estree]) => ({
    format: standalone.format,
    plugins: [babel, estree],
  }));
  return modules;
}

/** Prettier's message in one line, without its code frame and with the line number first. */
function describe(e: unknown): string {
  const err = e as { message?: unknown; loc?: { start?: { line?: unknown } } };
  const first = String(typeof err?.message === "string" ? err.message : e).split("\n")[0];
  const message = first.replace(/\s*\(\d+:\d+\)\s*$/, "");
  const line = err?.loc?.start?.line;
  return typeof line === "number" ? `line ${line}: ${message}` : message;
}

export async function formatInit(text: string): Promise<FormatResult> {
  try {
    const { format, plugins } = await load();
    const out = await format(text, { ...FORMAT_OPTIONS, plugins: plugins as never });
    // Prettier ends a script with a newline; an empty script stays empty.
    return { ok: true, text: text.trim() === "" ? text : out.replace(/\n+$/, "\n") };
  } catch (e) {
    return {
      ok: false,
      message: `Nothing was formatted: ${describe(e)}`,
    };
  }
}
