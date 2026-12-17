import { describe, expect, it } from "vite-plus/test";
import { checkExtendScript, checkText, type ProblemKind } from "./es3-check";

/** Each case's claim was measured in InDesign 2025 through CC3's engine. */

const on = (code: string) => checkExtendScript(code, { babel: true }).problems;
const off = (code: string) => checkExtendScript(code, { babel: false }).problems;
const kinds = (ps: { kind: ProblemKind; message: string }[]) =>
  ps.map((p) => `${p.kind}: ${p.message.split(":")[0]}`);

describe("checkExtendScript, the Babel step on (the default)", () => {
  it("finds nothing in what Babel and the polyfills carry", () => {
    expect(
      on(`const xs = [1, 2, 3].map((x) => x * 2);
let { a, b: [c] } = { a: 1, b: [2] };
function* g() { yield 1; }
for (const v of xs) a += v;
class K extends Object { m() { return \`t\${a}\`; } static s = 1; }
var o = { default: 1, a, [c]: 2, f() {} };
var r = /a.b/s.test("x") && /a/u.test("a");
Math.max(...xs) ** 2 ?? o?.a;
JSON.stringify(new Map()); typeof Promise === "undefined";`),
    ).toEqual([]);
  });

  it("async and top-level await fail: no Promise", () => {
    expect(kinds(on("async function f() { await 1; }"))).toEqual(["fails: async function"]);
    expect(kinds(on("var f = async () => 1;"))).toEqual(["fails: async function"]);
    expect(kinds(on("await app.activeDocument;"))).toEqual(["fails: top-level await"]);
  });

  it("getters fail, in a literal and in a class", () => {
    expect(kinds(on("var o = { get x() { return 1; } };"))).toEqual(["fails: object getter"]);
    expect(kinds(on("class K { set x(v) {} }"))).toEqual(["fails: class setter"]);
  });

  it("globals neither Babel nor the polyfills supply fail, unless declared or feature-tested", () => {
    expect(kinds(on("new Promise(function (r) { r(1); }); setTimeout(f, 1);"))).toEqual([
      "fails: `Promise`",
      "fails: `setTimeout`",
    ]);
    expect(on("var Symbol = 1; Symbol + 1; function require(x) {} require('a');")).toEqual([]);
    expect(on("typeof globalThis !== 'undefined'; o.fetch(); o.Promise;")).toEqual([]);
  });

  it("BigInt literals, new.target and import() fail", () => {
    expect(kinds(on("10n"))).toEqual(["fails: BigInt literal"]);
    expect(kinds(on("function F() { return new.target; }"))).toEqual([
      "fails: `new.target` / `import.meta`",
    ]);
    expect(kinds(on("import('x')"))).toEqual(["fails: `import()`"]);
  });

  it("regular expressions: lookbehind silently wrong, named groups fail, the y flag fails", () => {
    expect(kinds(on("/(?<=a)b/.test('ab')"))).toEqual(["wrong: lookbehind `(?<=…)` / `(?<!…)`"]);
    expect(kinds(on("/(?<!a)b/"))).toHaveLength(1);
    expect(kinds(on("/(?<y>\\d+)/.exec('1')"))).toEqual(["fails: named group"]);
    expect(kinds(on("/a/y"))).toEqual(["fails: regular expression flag `y`"]);
    expect(on("/a(?=b)(?:c)+?/gim")).toEqual([]);
  });

  it("a RegExp built from a string is never rewritten: its flags and groups reach ExtendScript", () => {
    expect(kinds(on("new RegExp('a.b', 's')"))).toEqual(["fails: regular expression flag `s`"]);
    expect(kinds(on("RegExp('(?<n>a)')"))).toEqual(["wrong: named group"]);
    expect(on("new RegExp(pattern, 'g'); new RegExp('a', flags)")).toEqual([]);
  });

  it("a preprocessor line fails: Babel cannot parse it; the rest is still checked", () => {
    const ps = on("#target indesign\n  #include 'lib.jsx'\nnew Promise(f);");
    expect(ps.map((p) => [p.line, p.column, p.kind])).toEqual([
      [1, 1, "fails"],
      [2, 3, "fails"],
      [3, 5, "fails"],
    ]);
    expect(ps[0]!.message).toContain("`#target`");
  });

  it("a syntax error is the one problem, with its position", () => {
    const ps = on("var a = ;\nnew Promise(f);");
    expect(ps).toEqual([
      { line: 1, column: 9, kind: "fails", message: "SyntaxError: Unexpected token" },
    ]);
  });

  it("leaves the ternary and && / || groupings to Babel's plugins", () => {
    expect(on("a ? b : c ? d : e; x || y && z; p | q & r;")).toEqual([]);
  });
});

describe("checkExtendScript, the Babel step off", () => {
  it("modern syntax fails, each with its position", () => {
    const ps = off("let a = 1;\nvar t = `x`;\nvar o = { a };");
    expect(ps.map((p) => [p.line, p.column, p.kind])).toEqual([
      [1, 1, "fails"],
      [2, 9, "fails"],
      [3, 11, "fails"],
    ]);
    expect(ps[0]!.message).toBe(
      "`let`: not ES3, and the Babel step is off; ExtendScript cannot parse it",
    );
  });

  it("what ExtendScript parses passes: const, trailing commas, a reserved word after a dot", () => {
    expect(
      off("const k = 1; var o = { a: 1, }; var l = [1, 2,]; o.class = 2; o['default'];"),
    ).toEqual([]);
  });

  it("covers the ES5+ syntax list", () => {
    const code = [
      "var o = { default: 1, [k]: 2, m() {} };",
      "f(...xs); function g(a = 1, ...r) {}",
      "var [p] = xs; var { q } = o;",
      "for (var v of xs) {}",
      "function* gen() {}",
      "o?.a; o ?? 1; 2 ** 3; o.x ??= 1;",
      "try {} catch {}",
      "class K {}",
      "tag`x`;",
    ].join("\n");
    const messages = off(code).map((p) => p.message.split(":")[0]);
    expect(messages).toEqual([
      "reserved word `default` as a key (quote it)",
      "computed property key",
      "method shorthand",
      "spread `...`",
      "default parameter value",
      "rest `...`",
      "destructuring",
      "destructuring",
      "`for…of`",
      "generator function",
      "optional chaining `?.`",
      "`??`",
      "`**`",
      "`??=`",
      "`catch` without a binding",
      "class",
      "tagged template",
    ]);
  });

  it("arrows, \\u{…} and nested groupings are silently wrong; a ternary in a then branch fails", () => {
    expect(kinds(off("var f = function () { return [1].map(x => x); };"))).toEqual([
      "wrong: arrow function",
    ]);
    expect(kinds(off("var s = '\\u{41}';"))).toEqual(["wrong: `\\u{…}` escape"]);
    expect(kinds(off("a ? b : c ? d : e;"))).toEqual([
      "wrong: a ternary in a ternary's else branch, unparenthesised",
    ]);
    expect(kinds(off("a ? b ? c : d : e;"))).toEqual([
      "fails: a ternary in a ternary's then branch, unparenthesised",
    ]);
    expect(kinds(off("x || y && z; p | q ^ r; p ^ q & r;"))).toEqual([
      "wrong: `||` with an unparenthesised `&&` on its right",
      "wrong: `|` with an unparenthesised `^` on its right",
      "wrong: `^` with an unparenthesised `&` on its right",
    ]);
  });

  it("parenthesised groupings, and the safe directions, pass", () => {
    expect(
      off("a ? b : (c ? d : e); a ? (b ? c : d) : e; x || (y && z); x && y || z; (p | q) & r;"),
    ).toEqual([]);
  });

  it("regular expressions: the s and u flags fail too; named groups never match", () => {
    expect(kinds(off("/a.b/s; /a/u;"))).toEqual([
      "fails: regular expression flag `s`",
      "fails: regular expression flag `u`",
    ]);
    expect(kinds(off("/(?<y>a)/"))).toEqual(["wrong: named group"]);
  });

  it("a preprocessor line is ExtendScript's own: no problem", () => {
    expect(off("#target indesign\n#targetengine 'x'\nvar a = 1;")).toEqual([]);
  });

  it("a syntax error says ExtendScript-only syntax may still run", () => {
    const [p] = off("var x = <root/>;");
    expect(p!.kind).toBe("fails");
    expect(p!.message).toContain("E4X");
  });
});

describe("edge cases from review r-mvdlj3t6", () => {
  it("an assignment does not declare a global; a parameter or catch binding does", () => {
    expect(kinds(on("Promise = makePromise(); Promise.resolve(1);"))).toEqual(["fails: `Promise`"]);
    expect(on("function f(Promise) { return Promise; } try {} catch (Symbol) { Symbol; }")).toEqual(
      [],
    );
    expect(on("var { a: [Proxy] } = o; Proxy;")).toEqual([]);
  });

  it("a preprocessor line inside a comment is no directive", () => {
    expect(on("/*\n#target indesign\n*/\nvar a = 1;")).toEqual([]);
    expect(kinds(on("// note\n#target indesign\n1"))).toEqual(["fails: `#target`"]);
  });

  it("numeric separators and binary or octal literals fail with Babel off", () => {
    expect(kinds(off("var a = 1_000, b = 0b1, c = 0o7, d = 0x1F, e = 1.5e3;"))).toEqual([
      "fails: numeric literal `1_000`",
      "fails: numeric literal `0b1`",
      "fails: numeric literal `0o7`",
    ]);
    expect(on("1_000 + 0b1")).toEqual([]);
  });

  it("a character class or an escape is no lookbehind or named group", () => {
    expect(on("/[(?<=)]/.test('('); /\\(?<=x/; /[(?<n>)]/;")).toEqual([]);
    expect(on("/\\\\k<n>/")).toEqual([]);
    expect(kinds(on("/(a)\\k<n>/"))).toEqual(["fails: named group"]);
  });

  it("typeof (Promise) is a feature test too", () => {
    expect(on("typeof (Promise) === 'undefined'; typeof ((Symbol));")).toEqual([]);
  });

  it("an escaped backslash before u{ is no code point escape", () => {
    expect(off("var s = '\\\\u{41}';")).toEqual([]);
    expect(kinds(off("var s = '\\\\\\u{41}';"))).toEqual(["wrong: `\\u{…}` escape"]);
  });
});

describe("checkText", () => {
  it("lists each problem with its line, column and kind", () => {
    const text = checkText(checkExtendScript("var a = 1;\nnew Promise(f);", { babel: true }));
    expect(text.split("\n")).toEqual([
      expect.stringContaining("ExtendScript pre-check (the panel's Babel step on): 1 problem."),
      "line 2:5  fails  `Promise`: not defined in ExtendScript, and CC3's polyfills do not supply it",
    ]);
  });

  it("says when nothing was found, and what it cannot see", () => {
    expect(checkText(checkExtendScript("1", { babel: false }))).toBe(
      "ExtendScript pre-check (the panel's Babel step off): nothing found. It reads syntax and globals only; run the code to be sure.",
    );
  });
});
