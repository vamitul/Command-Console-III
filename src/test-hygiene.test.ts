import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

/**
 * A known defect is `it.fails("… [O##]")`, which fails the run the day it starts passing.
 *
 * A conditional skip is legitimate only where the test needs an InDesign state the run cannot make
 * for itself (one of Vlad's saved documents, or no document at all). Each is listed below
 * with its reason; an entry that matches nothing fails too, so the list cannot go stale.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEST_DIRS = ["src", "types", "test", "tools", "webview-ui/src"];
const SELF = "src/test-hygiene.test.ts";

interface Allowed {
  file: string;
  /** The exact text of the skipping call on its line. */
  match: string;
  why: string;
}

export const ALLOWED: Allowed[] = [];

// Built from parts so this file does not match itself.
const SKIP = "sk" + "ip";
const FORBIDDEN: { name: string; re: RegExp }[] = [
  {
    name: `.${SKIP} / .only / .todo`,
    re: new RegExp(`\\b(?:it|test|describe|suite|bench)(?:\\.\\w+)*\\.(?:${SKIP}|only|todo)\\b`),
  },
  {
    name: "xit / xdescribe / xtest / fit / fdescribe",
    re: /\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(/,
  },
  { name: `${SKIP}If / runIf`, re: new RegExp(`\\.(?:${SKIP}If|runIf)\\s*\\(`) },
  { name: `the context's ${SKIP}()`, re: new RegExp(`(?<![.\\w])${SKIP}\\s*\\(`) },
];

export function violations(file: string, source: string, allowed: Allowed[] = ALLOWED) {
  const found: { file: string; line: number; rule: string; text: string }[] = [];
  const used = new Set<Allowed>();
  source.split("\n").forEach((text, i) => {
    const code = text.replace(/^\s*\/\/.*$/, "").replace(/^\s*\*.*$/, "");
    for (const { name, re } of FORBIDDEN) {
      if (!re.test(code)) continue;
      const ok = allowed.find((a) => a.file === file && code.includes(a.match));
      if (ok) used.add(ok);
      else found.push({ file, line: i + 1, rule: name, text: text.trim() });
    }
  });
  return { found, used };
}

function testFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && /\.test\.tsx?$/.test(d.name))
    .map((d) => path.relative(ROOT, path.join(d.parentPath, d.name)).split(path.sep).join("/"))
    .filter((f) => !f.includes("node_modules") && f !== SELF);
}

describe("no test is skipped, focused or left as a todo", () => {
  const files = TEST_DIRS.flatMap(testFiles);

  it("finds the test sources", () => {
    expect(files.length).toBeGreaterThan(40);
    expect(files).toContain("webview-ui/src/hooks/useConsole.test.ts");
  });

  it("no test source skips, focuses or leaves a todo outside the allow-list", () => {
    const used = new Set<Allowed>();
    const found = files.flatMap((f) => {
      const r = violations(f, readFileSync(path.join(ROOT, f), "utf8"));
      r.used.forEach((a) => used.add(a));
      return r.found;
    });
    expect(found).toEqual([]);
    expect(ALLOWED.filter((a) => !used.has(a)).map((a) => `${a.file}: ${a.match}`)).toEqual([]);
  });

  it.for([
    `it.${SKIP}("x", () => {});`,
    `describe.${SKIP}("x", () => {});`,
    `test.only("x", () => {});`,
    `it.todo("x");`,
    `it.concurrent.${SKIP}("x", () => {});`,
    `describe.each([1])("%s", () => { it.only("x", () => {}); });`,
    `xit("x", () => {});`,
    `xdescribe("x", () => {});`,
    `fit("x", () => {});`,
    `it.${SKIP}If(true)("x", () => {});`,
    `it.runIf(false)("x", () => {});`,
    `  if (cond) ${SKIP}("why");`,
    `async ({ ${SKIP} }) => { ${SKIP}(); }`,
  ])("flags %s", (line) => {
    expect(violations("test/x.test.ts", line).found).toHaveLength(1);
  });

  it.for([
    'it("skips nothing", () => {});',
    'it.fails("a known defect", () => {});',
    'it.for([1])("%s", () => {});',
    "// it.only in a comment is not code",
    " * describe.only in a doc comment",
    "const onlyOne = list.skipped;",
  ])("does not flag %s", (line) => {
    expect(violations("test/x.test.ts", line).found).toEqual([]);
  });

  it("an allow-list entry covers its own file only", () => {
    const line = '  if (none) skip("needs a saved document");';
    const allowed = [{ file: "test/a.test.ts", match: 'skip("needs a saved document")', why: "" }];
    expect(violations("test/a.test.ts", line, allowed).found).toEqual([]);
    expect(violations("test/b.test.ts", line, allowed).found).toHaveLength(1);
  });
});
