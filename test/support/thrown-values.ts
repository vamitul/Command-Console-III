// Shared by the UXP prelude's unit test (real script in Node) and test/indesign/execution.test.ts
// (real script in InDesign). Each must still produce exactly one done line: an uncaught
// UXPSCRIPT throw is a modal error box. `name` and `message` are what the done line must
// say.
export interface ThrownCase {
  label: string;
  code: string;
  name: string;
  message: string;
  /** The reported line. On UXP (V8) it is where the Error was CONSTRUCTED, not thrown. */
  line?: number;
}

// In ES3 so it runs raw. ExtendScript has no getters, so reading a property is safe, but turning an
// object into text runs its toString, which may throw.
export const ES_THROWN_VALUES: ThrownCase[] = [
  {
    label: "an object whose toString throws",
    code: 'throw { toString: function () { throw new Error("t"); } };',
    name: "Error",
    message: "[object Object]",
  },
  {
    label: "an object whose message is an object with a throwing toString",
    code: 'throw { message: { toString: function () { throw new Error("t"); } } };',
    name: "Error",
    message: "[object Object]",
  },
  {
    label: "an object whose name is an object with a throwing toString",
    code: 'throw { name: { toString: function () { throw new Error("t"); } }, message: "m" };',
    name: "Error",
    message: "m",
  },
  {
    label: "a plain object with a name and a message",
    code: 'throw { name: "N", message: "m" };',
    name: "N",
    message: "m",
  },
  {
    label: "an Error whose message is an object",
    code: 'var e = new Error("x");\ne.message = { a: 1 };\nthrow e;',
    name: "Error",
    message: "[object Error]",
  },
  {
    label: "an Error with an empty message",
    code: 'throw new Error("");',
    name: "Error",
    message: "",
  },
];

export const THROWN_VALUES: ThrownCase[] = [
  { label: "null", code: "throw null;", name: "Error", message: "null" },
  { label: "undefined", code: "throw undefined;", name: "Error", message: "undefined" },
  { label: "a string", code: 'throw "str";', name: "Error", message: "str" },
  { label: "a number", code: "throw 42;", name: "Error", message: "42" },
  { label: "a symbol", code: 'throw Symbol("s");', name: "Error", message: "Symbol(s)" },
  {
    label: "an object whose name getter throws",
    code: 'throw { get name() { throw new Error("n"); }, message: "m" };',
    name: "Error",
    message: "m",
  },
  {
    label: "an object whose message getter throws",
    code: 'throw { name: "N", get message() { throw new Error("m"); } };',
    name: "N",
    message: "[object Object]",
  },
  {
    label: "an object with no prototype",
    code: "throw Object.create(null);",
    name: "Error",
    message: "[object Object]",
  },
  {
    label: "a class instance with no message",
    code: "class Oops {}\nthrow new Oops();",
    name: "Error",
    message: "[object Oops]",
  },
  {
    label: "an Error whose message is an object",
    code: 'const e = new Error("x");\ne.message = { a: 1 };\nthrow e;',
    name: "Error",
    message: "[object Error]",
    line: 1,
  },
  {
    label: "an Error whose stack is an object with a throwing toString",
    code: 'const e = new Error("s");\ne.stack = { toString() { throw new Error("t"); } };\nthrow e;',
    name: "Error",
    message: "s",
  },
  {
    // 22.0 prerelease: no done line from the async body; 21 says "[object Error]"
    label: "an Error whose message is an object with a throwing toString",
    code: 'const e = new Error("s");\ne.message = { toString() { throw new Error("t"); } };\nthrow e;',
    name: "Error",
    message: "[object Error]",
  },
  {
    label: "an Error whose stack is a number",
    code: 'const e = new Error("s");\ne.stack = 42;\nthrow e;',
    name: "Error",
    message: "s",
  },
];
