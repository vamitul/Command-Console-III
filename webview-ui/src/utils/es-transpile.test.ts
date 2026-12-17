import { describe, expect, it } from "vite-plus/test";
import {
  lastHelperIndex,
  GROUPING_PLUGINS,
  PRESET_OPTIONS,
  transpileForExtendScript,
} from "./es-transpile";
import {
  parseEs3,
  unparenthesisedMixedOperators,
  unparenthesisedNestedTernaries,
} from "../../../test/support/es-source-check";

const REGRESSION = { tags: ["regression"] };

async function code(src: string): Promise<string> {
  const res = await transpileForExtendScript(src);
  if (!res.ok) throw new Error(res.error.message);
  return res.code;
}

describe("transpileForExtendScript", () => {
  it("downlevels modern syntax to ES3-friendly output", async () => {
    const res = await transpileForExtendScript(
      "const double = (x) => x * 2; let out = `got ${double(21)}`;",
    );
    if (!res.ok) throw new Error(res.error.message);
    expect(res.code).not.toContain("=>");
    expect(res.code).not.toContain("const ");
    expect(res.code).not.toContain("let ");
    expect(res.code).not.toContain("`");
    // eslint-disable-next-line no-implied-eval -- executing transpiler output is the point of the test
    const run = new Function(`${res.code}; return out;`) as () => string;
    expect(run()).toBe("got 42");
  });

  it("quotes reserved-word member access for the ES3 interpreter", async () => {
    const res = await transpileForExtendScript("opts.default = 1; opts.catch();");
    if (!res.ok) throw new Error(res.error.message);
    expect(res.code).toContain('["default"]');
    expect(res.code).toContain('["catch"]');
  });

  it("keeps statements on their typed lines (retainLines)", async () => {
    const res = await transpileForExtendScript("const a = 1;\nconst b = 2;\nboom();");
    if (!res.ok) throw new Error(res.error.message);
    const lines = res.code.split("\n");
    expect(lines[2]).toContain("boom()");
  });

  it("does not inject a strict-mode prologue (script mode)", async () => {
    const res = await transpileForExtendScript("var x = 1;");
    if (!res.ok) throw new Error(res.error.message);
    expect(res.code).not.toContain("use strict");
  });

  it("reports a syntax error with its line instead of throwing", async () => {
    const res = await transpileForExtendScript("var ok = 1;\nconst ((");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.name).toBe("SyntaxError");
    expect(res.error.line).toBe(2);
    expect(res.error.message).not.toMatch(/^unknown: /);
  });

  // ExtendScript misreads a nested ternary without parentheses, and Babel drops them
  // because the standard does not need them.
  for (const nested of ["x = a ? b : (c ? d : e);", "x = a ? (b ? c : d) : e;"]) {
    it(`keeps the parentheses of ${nested}`, REGRESSION, async () => {
      expect(await code(nested)).toBe(nested);
    });
  }
});

describe("nested ternaries come out parenthesised (CC3-R09 on user code)", () => {
  it("parenthesises a bare else-branch chain, every link", async () => {
    expect(await code("x = a ? b : c ? d : e;")).toBe("x = a ? b : (c ? d : e);");
    expect(await code("x = a ? 1 : b ? 2 : c ? 3 : d ? 4 : 5;")).toBe(
      "x = a ? 1 : (b ? 2 : (c ? 3 : (d ? 4 : 5)));",
    );
  });

  it("parenthesises a bare then-branch nest, at any depth", async () => {
    expect(await code("x = a ? b ? c : d : e;")).toBe("x = a ? (b ? c : d) : e;");
    expect(await code("x = a ? b ? c ? 1 : 2 : 3 : 4;")).toBe("x = a ? (b ? (c ? 1 : 2) : 3) : 4;");
  });

  it("keeps one pair around a ternary in a ternary's test", async () => {
    expect(await code("x = (a ? b : c) ? d : e;")).toBe("x = (a ? b : c) ? d : e;");
    expect(await code("x = (a ? b : c ? d : e) ? f : g;")).toBe(
      "x = (a ? b : (c ? d : e)) ? f : g;",
    );
  });

  it("reaches ternaries inside arrow bodies and template literals once downlevelled", async () => {
    const out = await code("const f = (n) => n ? `a${n > 1 ? 'x' : n < 0 ? 'y' : 'z'}` : '';");
    expect(unparenthesisedNestedTernaries(out)).toEqual([]);
    expect(out).toContain("(n < 0 ? 'y' : 'z')");
    expect(out).not.toContain("=>");
  });

  it("still computes what the user wrote", async () => {
    const src =
      "var r = []; for (var i = -1; i <= 1; i++) r.push(i === 0 ? 'z' : i < 0 ? 'n' : 'p'); r.join();";
    // eslint-disable-next-line no-implied-eval -- executing transpiler output is the point of the test
    expect(new Function(`return eval(${JSON.stringify(await code(src))});`)()).toBe("n,z,p");
  });

  it("keeps a multi-line chain on its typed lines", async () => {
    const out = await code("var a = 1;\nvar b = a\n  ? 1\n  : a < 0\n    ? 2\n    : 3;\nboom();");
    expect(unparenthesisedNestedTernaries(out)).toEqual([]);
    expect(out.split("\n").findIndex((l) => l.includes("boom()"))).toBe(6);
  });

  it("leaves code with no nested ternary byte-identical to the bare preset", async () => {
    const babel = await import("@babel/standalone");
    for (const src of [
      "const double = (x) => x * 2; let out = `got ${double(21)}`;",
      "var t = a ? b : c; f(a ? 1 : 2) ? g(b ? 3 : 4) : [c ? 5 : 6];",
      "class A { m() { return this.x ?? 1; } }",
    ]) {
      expect(await code(src), src).toBe(babel.transform(src, PRESET_OPTIONS)?.code);
    }
  });
});

// Babel's own helpers emit bare nested ternaries, so these sources must pull the helpers
// in.
const CORPUS = [
  "class A extends B { constructor() { super(); } static s() {} m() { return super.m(); } }",
  "const o = { ...p, q }; x = typeof s;",
  "let { a = 1, ...r } = o; for (const v of arr) {}",
  "const [x, ...ys] = arr; f(...ys);",
  "s = new Set([1]); [...s];",
  "function* g() { yield 1; }",
  "async function f() { await 1; }",
  "x = a?.b?.c ?? d; y = obj?.[k]?.(1);",
  "x = a ** b; a **= 2; x ||= 1; y &&= 2; z ??= 3;",
  "x = `a${b}c`; t`x${1}`;",
  "function f(a = 1, { b } = {}, ...c) {}",
  "o = { [k]: 1, m() {} };",
  "label: for (let i of [1, 2]) { const g = () => i; }",
  "class C { #p = 1; static #q; m() { return #p in this; } }",
  "const { a: { b = 2 } = {} } = o; [a, b] = [b, a];",
  "try {} catch {}",
  "x = 0b101 + 0o7 + 1_000;",
  "x = a ? b : c ? d : e; y = a ? b ? c : d : e;",
];

describe("Babel's output passes the engine-source checks", () => {
  for (const src of CORPUS) {
    it(`${src.slice(0, 50)}`, async () => {
      const out = await code(src);
      expect(() => parseEs3(out)).not.toThrow();
      expect(unparenthesisedNestedTernaries(out)).toEqual([]);
      expect(unparenthesisedMixedOperators(out)).toEqual([]);
    });
  }

  it("the corpus reaches the helpers that emit a bare && in an || right operand", async () => {
    // Without our plugin the scan does find some, so the tests above prove something.
    const babel = await import("@babel/standalone");
    const bare = (src: string) =>
      unparenthesisedMixedOperators(babel.transform(src, PRESET_OPTIONS)?.code ?? "");
    expect(bare("let { a = 1, ...r } = o; for (const v of arr) {}")).toContainEqual(
      expect.objectContaining({ operators: "||/&&" }),
    ); // _createForOfIteratorHelper
  });

  it("the corpus reaches the helpers that emit bare nested ternaries", async () => {
    const babel = await import("@babel/standalone");
    const bare = (src: string) =>
      unparenthesisedNestedTernaries(babel.transform(src, PRESET_OPTIONS)?.code ?? "");
    expect(bare("s = new Set([1]); [...s];")).not.toEqual([]); // _unsupportedIterableToArray
    expect(bare("const o = { ...p, q };")).not.toEqual([]); // _objectSpread2
    expect(bare("function* g() { yield 1; }").map((h) => h.branch)).toContain("then"); // regenerator
  });
});

// Babel puts its helpers at the top of the output, so an error in one has a line the user never
// typed. The transpile reports where the helpers end, and the ES engine drops an error's
// line up to there.
describe("the helper preamble's end line", () => {
  async function helperNames(): Promise<Set<string>> {
    // It exists at runtime, but not in @types/babel__standalone.
    const babel = (await import("@babel/standalone")) as unknown as {
      buildExternalHelpers(whitelist: undefined, outputType: "var"): string;
    };
    const all = babel.buildExternalHelpers(undefined, "var");
    return new Set([...all.matchAll(/babelHelpers\.(\w+) =/g)].map((m) => m[1]));
  }

  async function preambleOnly(src: string): Promise<string> {
    const babel = await import("@babel/standalone");
    const keepHelpers = () => ({
      post(file: { path: { node: { body: { type: string }[] } } }) {
        const body = file.path.node.body;
        body.length = lastHelperIndex(body) + 1;
      },
    });
    return (
      babel.transform(src, {
        ...PRESET_OPTIONS,
        plugins: [...GROUPING_PLUGINS, keepHelpers],
      })?.code ?? ""
    );
  }

  async function transpiled(src: string) {
    const res = await transpileForExtendScript(src);
    if (!res.ok) throw new Error(res.error.message);
    return res;
  }

  it.for([
    ["class G {}\nG();", 1],
    ["class G {}; G();", 1],
    ["var a = 1;\nclass G {}\nG();", 1],
    ["// c\nclass G {}", 1],
    ["\n\nclass G {}", 1],
    ["'use strict'; class A {}", 1],
    ["function* g() { yield 1; }", 2],
    ["function* g() { yield 1; }\nboom2();", 2],
    ["var a = 1;\nasync function f() { await 1; }\nboom3();", 2],
    // Babel declares `var _templateObject;` before the helper.
    ["t`x${1}`;", 1],
  ] as const)("%j: the helpers end on line %i", async ([src, line]) => {
    expect((await transpiled(src)).helperEndLine).toBe(line);
  });

  it.for(["var x = 1;", "", "x = a ? b : c ? d : e;", "try {} catch (e) {}", "// only a comment"])(
    "%j: no helpers, 0",
    async (src) => {
      expect((await transpiled(src)).helperEndLine).toBe(0);
    },
  );

  it("a failed transpile reports no end line", async () => {
    const res = await transpileForExtendScript("class {");
    expect(res.ok).toBe(false);
    expect(res).not.toHaveProperty("helperEndLine");
  });

  for (const src of [...CORPUS, "class G {}\nG();", "function* g() { yield 1; }\nboom2();"]) {
    it(`exact over the corpus: ${src.slice(0, 50)}`, async () => {
      const { code: out, helperEndLine } = await transpiled(src);
      const preamble = await preambleOnly(src);
      expect(out.startsWith(preamble)).toBe(true);
      expect(helperEndLine).toBe(preamble === "" ? 0 : preamble.split("\n").length);
      // No helper Babel declared comes after the reported line.
      const names = await helperNames();
      for (const m of out.matchAll(/function _([A-Za-z]+?)\d*\(/g)) {
        if (!names.has(m[1])) continue;
        expect(out.slice(0, m.index).split("\n").length, m[0]).toBeLessThanOrEqual(helperEndLine);
      }
      expect(out).not.toContain("cc3-helper-end");
    });
  }

  it("the output is byte-identical to Babel's without the marker", async () => {
    const babel = await import("@babel/standalone");
    for (const src of [
      ...CORPUS,
      "// c\nclass G {}",
      "/* a */\nclass A {}",
      "x = 1; /* hi */ class G {}",
    ]) {
      const plain = babel.transform(src, {
        ...PRESET_OPTIONS,
        plugins: GROUPING_PLUGINS,
      })?.code;
      expect(await code(src), src).toBe(plain);
    }
  });

  it("the user's own text that looks like the marker is left alone", async () => {
    const src = 'var s = "/*cc3-helper-end-x*/"; /*cc3-helper-end-y*/ class A {}';
    const out = await code(src);
    expect(out).toContain('"/*cc3-helper-end-x*/"');
    expect(out).toContain("/*cc3-helper-end-y*/");
  });

  it("the user's line 2 and on stay past a one-line preamble", async () => {
    const { code: out, helperEndLine } = await transpiled("class G {}\nG();\nthrow 1;");
    expect(helperEndLine).toBe(1);
    expect(out.split("\n")[1]).toBe("G();");
    expect(out.split("\n")[2]).toBe("throw 1;");
  });
});

// ExtendScript gives && and || the same rank, and &, ^ and | too, and groups them left to right.
describe("a tighter operator in a looser one's right operand comes out parenthesised", () => {
  it.for([
    ["x = a || b && c;", "x = a || (b && c);"],
    ["x = a || (b && c);", "x = a || (b && c);"], // the user's own parentheses, kept
    ["x = a || b || c && d && e;", "x = a || b || (c && d && e);"],
    [
      "x = a | b & c; y = a | b ^ c; z = a ^ b & c;",
      "x = a | (b & c);y = a | (b ^ c);z = a ^ (b & c);",
    ],
    ["x = a | b ^ c & d;", "x = a | (b ^ (c & d));"],
  ] as const)("%s → %s", async ([src, want]) => {
    expect((await code(src)).replace(/;\s+/g, ";")).toBe(want);
  });

  it.for([
    "x = a && b || c;",
    "x = (a || b) && c;",
    "x = a & b | c;",
    "x = a || b | c;",
    "x = a + b * c;",
    "x = a || b || c;",
    "x = a || f(b && c);",
  ])("leaves %s as Babel prints it", async (src) => {
    const babel = await import("@babel/standalone");
    expect(await code(src)).toBe(babel.transform(src, PRESET_OPTIONS)?.code);
  });

  it("still computes what the user wrote", async () => {
    const src =
      "var r = []; for (var i = 0; i < 2; i++) r.push(i === 1 || i === 0 && false); r.join();";
    // eslint-disable-next-line no-implied-eval -- executing transpiler output is the point of the test
    expect(new Function(`return eval(${JSON.stringify(await code(src))});`)()).toBe("false,true");
  });
});
