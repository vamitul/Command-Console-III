import { describe, expect, it } from "vite-plus/test";
import { echoLastValue } from "./last-value";

/**
 * A UXP command with statements gives its last expression's value, as ExtendScript does. The rewritten source runs as the engine runs it: a Function body, or an AsyncFunction
 * one when it awaits. The live proof is test/indesign/execution.test.ts.
 */

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as FunctionConstructor;
function run(code: string, params: Record<string, unknown> = {}, async = false): unknown {
  const Fn = async ? AsyncFunction : Function;
  return new Fn(...Object.keys(params), echoLastValue(code))(...Object.values(params));
}

const PETER_1 =
  "const { PageSideOptions } = require('indesign'); app.documents.item(0).pages.item(0).side.equals(PageSideOptions.LEFT_HAND);";
const PETER_2 =
  "list = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']; filtered = list.filter (function (s) {return s.length > 4});";

describe("echoLastValue: the last expression statement becomes the return", () => {
  it("Peter's first example: a destructuring require, then a call", () => {
    const LEFT = { name: "LEFT_HAND" };
    const side = { equals: (o: unknown) => o === LEFT };
    const app = { documents: { item: () => ({ pages: { item: () => ({ side }) } }) } };
    const require = () => ({ PageSideOptions: { LEFT_HAND: LEFT } });
    expect(run(PETER_1, { app, require })).toBe(true);
    expect(echoLastValue(PETER_1)).toBe(
      "const { PageSideOptions } = require('indesign'); return (app.documents.item(0).pages.item(0).side.equals(PageSideOptions.LEFT_HAND));",
    );
  });

  it("Peter's second example: two assignments, the filter's result", () => {
    // A Function body is sloppy: the undeclared names are the scope's, as in UXPSCRIPT.
    const scope: Record<string, unknown> = { list: undefined, filtered: undefined };
    const code = "var list, filtered; " + PETER_2;
    expect(run(code, scope)).toEqual(["Three", "Seven", "Eight"]);
  });

  it.for([
    ["semicolon-less", "const a = 2\na * 21", 42],
    ["ending in a line comment", "const a = 2;\na * 21 // the answer", 42],
    ["ending in a block comment", "const a = 2;\na * 21; /* the answer */", 42],
    ["ending in empty statements", "const a = 2;\na * 21;;;", 42],
    ["a parenthesised last expression", "const a = 2;\n(a * 21);", 42],
    ["a sequence", "let a = 1;\na++, a * 21", 42],
    ["after a function declaration", "function f() { return 42; }\nf()", 42],
  ] as const)("%s", ([, code, value]) => {
    expect(run(code)).toBe(value);
  });

  it("keeps every line where it was: an error's line does not move", () => {
    const code = "const a = 1;\n\na + 1 // c\n";
    expect(echoLastValue(code).split("\n")).toHaveLength(code.split("\n").length);
    expect(echoLastValue(code).split("\n")[2]).toBe("return (a + 1); // c");
  });

  it("awaits at the top level: the last value after the await", async () => {
    expect(await run("const a = await Promise.resolve(40);\na + 2", {}, true)).toBe(42);
  });
});

describe("echoLastValue: what is left as it is (negative)", () => {
  it.for([
    ["a lone expression: the engine's own echo", "app.version"],
    ["a lone expression with a semicolon", "app.version;"],
    ["a final declaration", "const a = 1;\nconst b = a + 1;"],
    ["a final function declaration", "const a = 1;\nfunction f() { return a; }"],
    ["an explicit return", "const a = 1;\nreturn a + 1;"],
    ["a final if", "const a = 1;\nif (a) { a + 1; }"],
    ["a final block", "const a = 1;\n{ a + 1; }"],
    ["a final loop", "let a = 0;\nfor (const x of [1]) a += x;"],
    ["source that does not parse", "const a = 1;\na +"],
    ["empty source", ""],
    ["only a comment", "// nothing"],
  ] as const)("%s", ([, code]) => {
    expect(echoLastValue(code)).toBe(code);
  });

  it("a final declaration still gives undefined", () => {
    expect(run("const a = 1;\nconst b = a + 1;")).toBeUndefined();
  });

  it("an explicit return gives its own value, not the expression before it", () => {
    expect(run("const a = 1;\na + 100;\nreturn a + 1;")).toBe(2);
  });

  it("a body that awaits nothing returns a Promise as a Promise", () => {
    expect(run("const p = Promise.resolve(1);\np")).toBeInstanceOf(Promise);
  });
});
