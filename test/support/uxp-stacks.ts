// Captured in InDesign 21.6.0.57 over COM through UXP_ENGINE. The indesign project
// re-runs every `code` and checks the same `want` against the live engine. The init compiles into
// the command's body: its line N is compiled line 2 + N, and the cleaner is told so
// (`initBase`, 2).
export interface CapturedStack {
  label: string;
  code: string;
  init?: string;
  offset: number;
  raw: string;
  /** `initLine`: the init's line of the first frame, when that frame is the init's. */
  want: { line?: number; initLine?: number; stack?: string };
}

export const UXP_STACKS: CapturedStack[] = [
  {
    label: "checklist A: a nested throw on one line",
    code: 'function a(){ b(); } function b(){ throw new Error("boom"); } a();',
    offset: 2,
    raw: "Error: boom\n    at b (eval at <anonymous> (index0.js:201:12), <anonymous>:3:42)\n    at a (eval at <anonymous> (index0.js:201:12), <anonymous>:3:15)\n    at Object.eval (eval at <anonymous> (index0.js:201:12), <anonymous>:3:63)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: { line: 1, stack: "    at b (line 1)\n    at a (line 1)\n    at <top level> (line 1)" },
  },
  {
    label: "a nested throw over several lines",
    code: 'function a() {\n  b();\n}\nfunction b() {\n  throw new Error("boom");\n}\na();',
    offset: 2,
    raw: "Error: boom\n    at b (eval at <anonymous> (index0.js:201:12), <anonymous>:7:9)\n    at a (eval at <anonymous> (index0.js:201:12), <anonymous>:4:3)\n    at Object.eval (eval at <anonymous> (index0.js:201:12), <anonymous>:9:1)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: { line: 5, stack: "    at b (line 5)\n    at a (line 2)\n    at <top level> (line 7)" },
  },
  {
    label: "a throw in a named callback into Array.map",
    code: '[1].map(function cb(x) { throw new Error("in map"); });',
    offset: 2,
    raw: "Error: in map\n    at cb (eval at <anonymous> (index0.js:201:12), <anonymous>:3:32)\n    at Array.map (<anonymous>)\n    at Object.eval (eval at <anonymous> (index0.js:201:12), <anonymous>:3:5)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: {
      line: 1,
      stack: "    at cb (line 1)\n    at Array.map (native)\n    at <top level> (line 1)",
    },
  },
  {
    label: "a throw in an arrow callback into Array.map",
    code: '[1].map((x) => { throw new Error("in arrow"); });',
    offset: 2,
    raw: "Error: in arrow\n    at eval (eval at <anonymous> (index0.js:201:12), <anonymous>:3:24)\n    at Array.map (<anonymous>)\n    at Object.eval (eval at <anonymous> (index0.js:201:12), <anonymous>:3:5)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: {
      line: 1,
      stack: "    at <anonymous> (line 1)\n    at Array.map (native)\n    at <top level> (line 1)",
    },
  },
  {
    label: "a throw in a comparator into Array.sort",
    code: '[2,1].sort(function cmp(a, b) { throw new Error("in sort"); });',
    offset: 2,
    raw: "Error: in sort\n    at cmp (eval at <anonymous> (index0.js:201:12), <anonymous>:3:39)\n    at Array.sort (<anonymous>)\n    at Object.eval (eval at <anonymous> (index0.js:201:12), <anonymous>:3:7)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: {
      line: 1,
      stack: "    at cmp (line 1)\n    at Array.sort (native)\n    at <top level> (line 1)",
    },
  },
  {
    label: "a native TypeError at top level",
    code: "const o = null;\no.x;",
    offset: 2,
    raw: "TypeError: Cannot read properties of null (reading 'x')\n    at Object.eval (eval at <anonymous> (index0.js:201:12), <anonymous>:4:3)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: { line: 2 },
  },
  {
    label: "InDesign: a property of an invalid object",
    code: "app.documents.item(99).name",
    offset: 2,
    raw: "Error: ReferenceError: Object is invalid\n    at Object.eval (eval at <anonymous> (index0.js:198:10), <anonymous>:3:31)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: { line: 1 },
  },
  {
    label: "InDesign: an invalid parameter to findKeyStrings",
    code: "app.findKeyStrings(12345)",
    offset: 2,
    raw: "Error: Invalid value for parameter 'for' of method 'findKeyStrings'. Expected String, but received 12345.\n    at Object.eval (eval at <anonymous> (index0.js:198:10), <anonymous>:3:13)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: { line: 1 },
  },
  {
    label: "an init-script function called from the command",
    code: "helper();",
    init: 'var helper = function helper() { throw new Error("from init"); };',
    offset: 4,
    raw: "Error: from init\n    at helper (eval at <anonymous> (index0.js:362:18), <anonymous>:3:40)\n    at Object.eval (eval at <anonymous> (index0.js:362:18), <anonymous>:5:1)\n    at __start (index0.js:398:30)\n    at index0.js:427:19\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: { initLine: 1, stack: "    at helper (init script line 1)\n    at <top level> (line 1)" },
  },
  {
    label: "an init-script function declaration over several lines",
    code: "\nhelper2();",
    init: 'function helper2() {\n  throw new Error("from init decl");\n}',
    offset: 6,
    raw: "Error: from init decl\n    at helper2 (eval at <anonymous> (index0.js:362:18), <anonymous>:4:9)\n    at Object.eval (eval at <anonymous> (index0.js:362:18), <anonymous>:8:1)\n    at __start (index0.js:398:30)\n    at index0.js:427:19\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: {
      initLine: 2,
      stack: "    at helper2 (init script line 2)\n    at <top level> (line 2)",
    },
  },
  {
    label: "a throw after await in an async function",
    code: 'async function f() { await null; throw new Error("after await"); }\nawait f();',
    offset: 2,
    raw: "Error: after await\n    at f (eval at <anonymous> (index0.js:201:12), <anonymous>:3:40)\n    at async Object.eval (eval at <anonymous> (index0.js:201:12), <anonymous>:4:1)\n    at async index0.js:220:17\n    at async e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21506)",
    want: { line: 1, stack: "    at f (line 1)\n    at async <top level> (line 2)" },
  },
  {
    label: "a rejection from a timer callback",
    code: 'await new Promise((_, rej) => setTimeout(() => rej(new Error("later")), 0));',
    offset: 2,
    raw: "Error: later\n    at eval (eval at <anonymous> (index0.js:201:12), <anonymous>:3:52)\n    at uxp://uxp-internal/runtime_scripts_loader.js:2:28858",
    want: { line: 1, stack: "    at <anonymous> (line 1)" },
  },
  {
    label: "a function whose name has parens and a colon",
    code: 'const o = { "we(i)rd:name": function () { throw new Error("p"); } };\no["we(i)rd:name"]();',
    offset: 2,
    raw: "Error: p\n    at we(i)rd:name (eval at <anonymous> (index0.js:201:12), <anonymous>:3:49)\n    at Object.eval (eval at <anonymous> (index0.js:201:12), <anonymous>:4:18)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: { line: 1, stack: "    at we(i)rd:name (line 1)\n    at <top level> (line 2)" },
  },
  {
    label: "a class method",
    code: 'class K { m() { throw new Error("k"); } }\nnew K().m();',
    offset: 2,
    raw: "Error: k\n    at K.m (eval at <anonymous> (index0.js:201:12), <anonymous>:3:23)\n    at Object.eval (eval at <anonymous> (index0.js:201:12), <anonymous>:4:9)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: { line: 1, stack: "    at K.m (line 1)\n    at <top level> (line 2)" },
  },
  {
    label: "recursion past Error.stackTraceLimit (10)",
    code: 'function r(n) { if (n === 0) throw new Error("deep"); return r(n - 1); }\nr(50);',
    offset: 2,
    raw: "Error: deep\n    at r (eval at <anonymous> (index0.js:201:12), <anonymous>:3:36)\n    at r (eval at <anonymous> (index0.js:201:12), <anonymous>:3:62)\n    at r (eval at <anonymous> (index0.js:201:12), <anonymous>:3:62)\n    at r (eval at <anonymous> (index0.js:201:12), <anonymous>:3:62)\n    at r (eval at <anonymous> (index0.js:201:12), <anonymous>:3:62)\n    at r (eval at <anonymous> (index0.js:201:12), <anonymous>:3:62)\n    at r (eval at <anonymous> (index0.js:201:12), <anonymous>:3:62)\n    at r (eval at <anonymous> (index0.js:201:12), <anonymous>:3:62)\n    at r (eval at <anonymous> (index0.js:201:12), <anonymous>:3:62)\n    at r (eval at <anonymous> (index0.js:201:12), <anonymous>:3:62)",
    want: {
      line: 1,
      stack:
        "    at r (line 1)\n    at r (line 1)\n    at r (line 1)\n    at r (line 1)\n    at r (line 1)\n    at r (line 1)\n    at r (line 1)\n    at r (line 1)\n    at r (line 1)\n    at r (line 1)",
    },
  },
  {
    label: "a compile error (new AsyncFunction)",
    code: "const ((",
    offset: 2,
    raw: "SyntaxError: Unexpected token '('\n    at new AsyncFunction (<anonymous>)\n    at index0.js:201:12\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: {},
  },
  {
    label: "an Error built on line 1, thrown on line 3",
    code: 'const e = new Error("x");\n\nthrow e;',
    offset: 2,
    raw: "Error: x\n    at Object.eval (eval at <anonymous> (index0.js:201:12), <anonymous>:3:11)\n    at index0.js:220:28\n    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)\n    at e.exports.loadMainModule (uxp://uxp-internal/runtime_scripts_loader.js:2:17817)\n    at e.exports.<anonymous> (uxp://uxp-internal/pluginmanager_scripts.js:2:77966)\n    at PluginCommand._runCommand (uxp://uxp-internal/pluginmanager_scripts.js:2:10847)\n    at uxp://uxp-internal/pluginmanager_scripts.js:2:9842",
    want: { line: 1 },
  },
];
