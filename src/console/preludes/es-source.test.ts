import { describe, expect, it } from "vite-plus/test";
import { ES_POLYFILLS_FN } from "./es-polyfills";
import { ES_ENGINE } from "./es-prelude";
import { DICT_ENGINE } from "./dict-engine";
import { INSPECT_ENGINE } from "./inspect-engine";
import { RENDER_ENGINE } from "./render-engine";
import { HIGHLIGHT_ENGINE } from "./highlight-engine";
import { SANDBOX_ENGINE } from "./sandbox-engine";
import { OUTLINE_ENGINE } from "./outline-engine";
import {
  parseEs3,
  nonAsciiLiterals,
  unknownDirectiveComments,
  unparenthesisedMixedOperators,
  unparenthesisedNestedTernaries,
} from "../../../test/support/es-source-check";

/**
 * V8 accepts what ExtendScript gets wrong, so the sources are checked here. The polyfills
 * are also part of ES_ENGINE; they are checked alone so that a failure names them.
 */

const SOURCES = {
  ES_POLYFILLS_FN,
  ES_ENGINE,
  DICT_ENGINE,
  INSPECT_ENGINE,
  RENDER_ENGINE,
  HIGHLIGHT_ENGINE,
  SANDBOX_ENGINE,
  OUTLINE_ENGINE,
};

describe("ExtendScript source is ES3", () => {
  // Such a character would have to survive every step on the way to ExtendScript, so the
  // sources write an escape.
  for (const [name, source] of Object.entries(SOURCES)) {
    it(`${name} writes no literal non-ASCII in its strings and regexes`, () => {
      expect(nonAsciiLiterals(source)).toEqual([]);
    });
  }

  it("flags a literal non-ASCII character in a string or a regex, not in a comment (negative)", () => {
    const lit = String.fromCharCode(0xffff);
    expect(nonAsciiLiterals(`var r = /[a-${lit}]/;`)).toHaveLength(1);
    expect(nonAsciiLiterals(`var s = "caf${String.fromCharCode(0xe9)}";`)).toHaveLength(1);
    expect(nonAsciiLiterals(`// caf${String.fromCharCode(0xe9)} — ok\nvar s = "\\u00e9";`)).toEqual(
      [],
    );
  });

  for (const [name, source] of Object.entries(SOURCES)) {
    it(`${name} parses as ES3`, () => {
      expect(() => parseEs3(source)).not.toThrow();
    });
  }

  it("the ES3 parse rejects every form newer than ES3", () => {
    for (const modern of [
      "let x = 1;",
      "const x = 1;",
      "var f = () => 1;",
      "var s = `t`;",
      "class A {}",
      "f(...a);",
      "var o = { get x() { return 1; } };",
      "for (var x of y) {}",
      "var o = { a };",
      "function f(a) { a = 1; } function g(b = 1) {}",
      "var { a } = o;",
      "x = a ?? b;",
      "function* g() {}",
    ]) {
      expect(() => parseEs3(modern), modern).toThrow();
    }
  });

  it("the ES3 parse accepts ES3, and modern-looking text in strings, comments and regexes", () => {
    for (const es3 of [
      "var f = function (a) { return a ? 1 : 2; };",
      "var o = { 'default': 1 }; o.default = o['class'];",
      'var s = "let x = () => `t`";',
      "// const x = 1;\n/* class A {} */ var y = 1;",
      "var r = /=>|\\.\\.\\./g;",
    ]) {
      expect(() => parseEs3(es3), es3).not.toThrow();
    }
  });
});

describe("ExtendScript source parenthesises nested ternaries", () => {
  for (const [name, source] of Object.entries(SOURCES)) {
    it(`${name} has no unparenthesised ternary in a ternary branch`, () => {
      expect(unparenthesisedNestedTernaries(source)).toEqual([]);
    });
  }

  it("flags a ternary in the else branch — the form ExtendScript misparses", () => {
    expect(unparenthesisedNestedTernaries("x = a ? b : c ? d : e;")).toEqual([
      { branch: "else", line: 1, text: "c ? d : e" },
    ]);
    expect(
      unparenthesisedNestedTernaries("r = end === undefined ? len : end < 0 ? len + end : end;"),
    ).toHaveLength(1);
    expect(unparenthesisedNestedTernaries("x = a ? 1 : b ? 2 : c ? 3 : 4;")).toHaveLength(2);
  });

  it("flags a ternary in the then branch — a compile error in ExtendScript", () => {
    expect(unparenthesisedNestedTernaries("x = a ? b ? c : d : e;")).toEqual([
      { branch: "then", line: 1, text: "b ? c : d" },
    ]);
  });

  it("reports the line of the nested ternary", () => {
    const src = "var a = 1;\nvar b = a ? 1\n  : a < 0 ? 2 : 3;";
    expect(unparenthesisedNestedTernaries(src)).toMatchObject([{ branch: "else", line: 3 }]);
  });

  it("accepts the parenthesised forms and ternaries nested deeper than a branch", () => {
    for (const ok of [
      "x = a ? b : (c ? d : e);",
      "x = a ? (b ? c : d) : e;",
      "x = (a ? b : c) ? d : e;",
      "x = a ? b : f(c ? d : e);",
      "x = a ? b : c + (d ? e : f);",
      "x = a ? [b ? c : d] : e;",
      "x = a ? b : c;",
    ]) {
      expect(unparenthesisedNestedTernaries(ok), ok).toEqual([]);
    }
  });

  it("ignores a ? … : … ? inside a string, a comment or a regex literal", () => {
    for (const quiet of [
      'var s = "a ? b : c ? d : e";',
      "var s = 'a ? b ? c : d : e';",
      "// x = a ? b : c ? d : e;\nvar y = 1;",
      "/* x = a ? b ? c : d : e; */ var y = 1;",
      "var r = /a ?b: c?d/;",
    ]) {
      expect(unparenthesisedNestedTernaries(quiet), quiet).toEqual([]);
    }
  });
});

// ExtendScript gives && and || the same rank, and &, ^ and | too, and groups them left to right.
describe("ExtendScript source parenthesises a tighter operator in a looser one's right operand", () => {
  for (const [name, source] of Object.entries(SOURCES)) {
    it(`${name} has no bare && in an || right operand, nor & / ^ in a | or ^ one`, () => {
      expect(unparenthesisedMixedOperators(source)).toEqual([]);
    });
  }

  it("flags each regrouped form, with its line", () => {
    expect(unparenthesisedMixedOperators("x = a || b && c;")).toEqual([
      { operators: "||/&&", line: 1, text: "b && c" },
    ]);
    const three = ["x = a | b & c;", "y = a | b ^ c;", "z = a ^ b & c;"].join("\n");
    expect(unparenthesisedMixedOperators(three)).toEqual([
      { operators: "|/&", line: 1, text: "b & c" },
      { operators: "|/^", line: 2, text: "b ^ c" },
      { operators: "^/&", line: 3, text: "b & c" },
    ]);
    // From Babel's for…of helper.
    expect(
      unparenthesisedMixedOperators(
        'if (Array.isArray(r) || (t = u(r)) || e && r && "number" == typeof r.length) {}',
      ),
    ).toHaveLength(1);
  });

  it("accepts the parenthesised forms, the left operand, and the levels ExtendScript gets right", () => {
    for (const ok of [
      "x = a || (b && c);",
      "x = a && b || c;",
      "x = (a || b) && c;",
      "x = a | (b & c);",
      "x = a & b | c;",
      "x = a || b | c;",
      "x = a && b | c;",
      "x = a | b == c;",
      "x = a + b * c;",
      "x = a || f(b && c);",
      "x = a || !(b && c);",
      "x = a || b || c; y = a && b && c;",
    ]) {
      expect(unparenthesisedMixedOperators(ok), ok).toEqual([]);
    }
  });

  it("ignores the form inside a string, a comment or a regex literal", () => {
    for (const quiet of [
      'var s = "a || b && c";',
      ["// a || b && c", "var y = 1;"].join("\n"),
      "var r = /a|b&c/;",
    ]) {
      expect(unparenthesisedMixedOperators(quiet), quiet).toEqual([]);
    }
  });
});

// ExtendScript reads a line comment that starts with @ as a directive.
describe("ExtendScript source has no line comment starting with @ but its directives", () => {
  for (const [name, source] of Object.entries(SOURCES)) {
    it(`${name} has no // @… comment ExtendScript would not compile`, () => {
      expect(unknownDirectiveComments(source)).toEqual([]);
    });
  }

  it("flags `// @word` and an unknown `//@word`, with their lines — each a Syntax error in ExtendScript", () => {
    expect(unknownDirectiveComments("var a = 1;\n// @rwaccess is here\n//@foo bar\n")).toEqual([
      { line: 2, text: "// @rwaccess is here" },
      { line: 3, text: "//@foo bar" },
    ]);
    expect(unknownDirectiveComments("x = 1; // @name after code")).toHaveLength(1);
  });

  it("accepts the real directives, an @ later in the comment, and @ in strings, block comments and regexes", () => {
    for (const ok of [
      "//@targetengine 'x'\nvar a = 1;",
      "//@include 'json2.js'",
      "// the @rwaccess is here",
      "/* @rwaccess */ var a = 1;",
      'var s = "// @name";',
      "var r = /@name/;",
    ]) {
      expect(unknownDirectiveComments(ok), ok).toEqual([]);
    }
  });
});
