import { createHash } from "node:crypto";
import vm from "node:vm";
import { describe, expect, it } from "vite-plus/test";
import { ES_ENGINE, ES_ENGINE_VERSION } from "./es-prelude";
import { ARG_DAMAGED, ARG_NO_DECODER, encodeArg } from "../script-args";
import type { Envelope, ExecuteLogEntry } from "../../../types/messages";
import { nestedArrays, renderedDepth } from "../../../test/support/depth";
import { ES_THROWN_VALUES } from "../../../test/support/thrown-values";

/**
 * Runs the real engine script in a fresh V8 context (node:vm), with shims for `$` and `File`; the
 * bridge file is an array of lines. V8 is not ExtendScript: ExtendScript's own values are
 * tested over COM (test/indesign/).
 */

const REGRESSION = { tags: ["regression"] };

interface DoneLine {
  t: "done";
  ok: boolean;
  result?: Envelope;
  error?: Envelope;
}

interface EsRun {
  lines: string[];
  logs: ExecuteLogEntry[];
  done: DoneLine;
  /** What the script threw, if anything. Nothing should escape it. */
  escaped: unknown;
}

function createEngine() {
  const lines: string[] = [];
  const paths: string[] = [];
  class File {
    encoding = "";
    lineFeed = "";
    constructor(readonly path: string) {
      paths.push(path);
    }
    open() {
      return true;
    }
    writeln(line: string) {
      lines.push(line);
    }
    close() {
      return true;
    }
  }
  const context = vm.createContext({ File });
  vm.runInContext("var $ = { global: this, stack: '' };", context);
  const script = vm.runInContext(`(function () {\n${ES_ENGINE}\n})`, context) as (
    ...args: unknown[]
  ) => void;

  return {
    context,
    paths,
    /**
     * `tail` is args[4..]: the undo name, the depth and the end line of Babel's helpers. Strings
     * are encoded, as runScript does, except in `raw`, which is the whole argument list.
     */
    run(
      code: string,
      {
        init = "",
        reset = false,
        tail = [] as unknown[],
        raw = undefined as unknown[] | undefined,
      } = {},
    ): EsRun {
      lines.length = 0;
      paths.length = 0;
      let escaped: unknown;
      try {
        if (raw) script(...raw);
        else script(encodeArg("bridge.txt"), encodeArg(init), encodeArg(code), reset, ...tail);
      } catch (e) {
        escaped = e;
      }
      const msgs = lines.map(
        (l) => JSON.parse(l) as { t: "log"; entry: ExecuteLogEntry } | DoneLine,
      );
      const dones = msgs.filter((m): m is DoneLine => m.t === "done");
      return {
        lines: [...lines],
        logs: msgs.flatMap((m) => (m.t === "log" ? [m.entry] : [])),
        done: dones[0],
        escaped,
      };
    },
  };
}

function expectOneDoneLine(r: EsRun) {
  expect(r.escaped).toBeUndefined();
  const dones = r.lines.filter((l) => JSON.parse(l).t === "done");
  expect(dones).toHaveLength(1);
  expect(JSON.parse(r.lines[r.lines.length - 1]).t).toBe("done");
}

describe("es engine script: exactly one done line on every path", () => {
  it("a value", () => {
    const r = createEngine().run("1 + 1");
    expectOneDoneLine(r);
    expect(r.done).toMatchObject({ ok: true, result: { dataType: "NUMBER", response: 2 } });
  });

  it("statements with no value", () => {
    const r = createEngine().run("var a = 1;");
    expectOneDoneLine(r);
    expect(r.done).toMatchObject({ ok: true, result: { dataType: "UNDEFINED" } });
  });

  it("logs, then the done line last", () => {
    const r = createEngine().run('console.log("a"); $.writeln("b"); 3');
    expectOneDoneLine(r);
    expect(r.logs.map((l) => l.parts[0].response)).toEqual(["a", "b"]);
  });

  it("a runtime throw", () => {
    const r = createEngine().run('throw new Error("boom");');
    expectOneDoneLine(r);
    expect(r.done).toMatchObject({
      ok: false,
      error: { dataType: "ERROR", response: { name: "Error", message: "boom" } },
    });
  });

  it("a user syntax error (the compile failure is a done line)", () => {
    const r = createEngine().run("var x = ;");
    expectOneDoneLine(r);
    expect(r.done).toMatchObject({ ok: false, error: { response: { name: "SyntaxError" } } });
  });

  it("a throwing init script warns, then the command still runs", () => {
    const r = createEngine().run("42", { init: 'throw new Error("bad init");' });
    expectOneDoneLine(r);
    expect(r.logs).toMatchObject([{ level: "warn" }]);
    expect(r.logs[0].parts[0].response).toBe("Init script failed: Error: bad init");
    expect(r.done).toMatchObject({ ok: true, result: { response: 42 } });
  });

  it("an init script that does not compile", () => {
    const r = createEngine().run("42", { init: "var = ;" });
    expectOneDoneLine(r);
    expect(r.logs[0].parts[0].response).toMatch(/^Init script failed: SyntaxError: /);
    expect(r.done).toMatchObject({ ok: true });
  });

  it("an init script that throws an object whose toString throws", REGRESSION, () => {
    const r = createEngine().run("42", {
      init: 'throw { toString: function () { throw new Error("t"); } };',
    });
    expectOneDoneLine(r);
    expect(r.logs[0].parts[0].response).toBe("Init script failed: Error: [object Object]");
    expect(r.done).toMatchObject({ ok: true });
  });

  it("the reset flag", () => {
    const engine = createEngine();
    engine.run("$M.n = 1");
    const r = engine.run("$M.n", { reset: true });
    expectOneDoneLine(r);
    expect(r.done).toMatchObject({ ok: true, result: { dataType: "UNDEFINED" } });
  });

  // The engine lives as long as InDesign runs, so it can hold an older plugin's serializer
  // (CC3-F07).
  for (const [label, stale] of [
    ["one with only parseResponse", "{ parseResponse: C.parseResponse }"],
    [
      "the previous one, without describeThrown",
      "{ parseResponse: C.parseResponse, userLine: C.userLine }",
    ],
  ]) {
    it(`a stale serializer is rebuilt: ${label}`, () => {
      const engine = createEngine();
      engine.run("1");
      vm.runInContext(`var C = $.global.__CC3; $.global.__CC3 = ${stale};`, engine.context);
      const r = engine.run('throw { toString: function () { throw new Error("t"); } };');
      expectOneDoneLine(r);
      expect(r.done).toMatchObject({ ok: false, error: { response: { name: "Error" } } });
    });
  }

  it.for([
    ["the previous version", ES_ENGINE_VERSION - 1],
    ["a later version", ES_ENGINE_VERSION + 1],
    ["the version as text", String(ES_ENGINE_VERSION)],
    ["no version", undefined],
  ])("a serializer with %s is rebuilt", REGRESSION, ([, version]) => {
    const engine = createEngine();
    engine.run("1");
    const C = vm.runInContext("$.global.__CC3", engine.context);
    C.version = version;
    C.staleMark = true;
    expectOneDoneLine(engine.run("1"));
    const now = vm.runInContext("$.global.__CC3", engine.context);
    expect(now).not.toBe(C);
    expect(now.version).toBe(ES_ENGINE_VERSION);
    expect(now.staleMark).toBeUndefined();
  });

  it("a serializer of this version is kept, not rebuilt (negative)", () => {
    const engine = createEngine();
    engine.run("1");
    const C = vm.runInContext("$.global.__CC3", engine.context);
    C.keptMark = true;
    expectOneDoneLine(engine.run("1"));
    expect(vm.runInContext("$.global.__CC3", engine.context)).toBe(C);
    expect(C.keptMark).toBe(true);
  });

  // When this fails, raise ES_ENGINE_VERSION in es-prelude.ts and put the new hash here.
  it("ES_ENGINE_VERSION is pinned to the engine script's hash", () => {
    const pinned = {
      version: 3,
      sha256: "7de09a6a3e58ea53b59b9b1f28e1ed23a09cbae41cd9f08b8f29d44c144508e6",
    };
    expect({
      version: ES_ENGINE_VERSION,
      sha256: createHash("sha256").update(ES_ENGINE).digest("hex"),
    }).toEqual(pinned);
  });

  it("a value whose serialization throws still ends in one done line", () => {
    const r = createEngine().run(
      '({ constructor: null, toString: function () { throw new Error("t"); } })',
    );
    expectOneDoneLine(r);
  });

  for (const [label, code, message] of [
    ["null", "throw null;", "null"],
    ["undefined", "throw undefined;", "undefined"],
    ["a string", 'throw "plain";', "plain"],
    ["a number", "throw 42;", "42"],
  ] as const) {
    it(`throwing ${label}`, () => {
      const r = createEngine().run(code);
      expectOneDoneLine(r);
      expect(r.done).toMatchObject({ ok: false, error: { response: { name: "Error", message } } });
    });
  }

  for (const c of ES_THROWN_VALUES) {
    it(`throwing ${c.label}`, REGRESSION, () => {
      const r = createEngine().run(c.code);
      expectOneDoneLine(r);
      expect(r.done).toMatchObject({
        ok: false,
        error: { dataType: "ERROR", response: { name: c.name, message: c.message } },
      });
    });
  }

  it("expectOneDoneLine fails on no done line, two, a trailing log, or an escape", () => {
    const done = JSON.stringify({ t: "done", ok: true });
    const log = JSON.stringify({ t: "log", entry: { level: "log", parts: [] } });
    const run = (lines: string[], escaped?: unknown) =>
      ({ lines, logs: [], done: JSON.parse(done), escaped }) as EsRun;
    expect(() => expectOneDoneLine(run([log]))).toThrow();
    expect(() => expectOneDoneLine(run([done, done]))).toThrow();
    expect(() => expectOneDoneLine(run([done, log]))).toThrow();
    expect(() => expectOneDoneLine(run([done], new Error("x")))).toThrow();
    expect(() => expectOneDoneLine(run([log, done]))).not.toThrow();
  });
});

describe("es engine script: the nesting-depth guard", () => {
  const depthRun = (engine: ReturnType<typeof createEngine>, n: number, tail: unknown[]) => {
    const r = engine.run(nestedArrays(n), { tail });
    expectOneDoneLine(r);
    return renderedDepth(r.done.result);
  };

  it.for([
    [2, { arrays: 2, end: "NTD" }],
    [4, { arrays: 4, end: "NTD" }],
    [6, { arrays: 6, end: "NTD" }],
    [20, { arrays: 20, end: "NTD" }],
  ] as const)("args[5] = %j renders that many levels, then NTD", ([d, expected]) => {
    expect(depthRun(createEngine(), 25, ["", d])).toEqual(expected);
  });

  it("a value exactly maxDepth deep renders whole", () => {
    expect(depthRun(createEngine(), 6, ["", 6])).toEqual({ arrays: 6, end: "NUMBER" });
  });

  it("takes the depth's string form too", () => {
    expect(depthRun(createEngine(), 9, ["", "6"])).toEqual({ arrays: 6, end: "NTD" });
  });

  it.for([
    [],
    [""],
    ["", 0],
    ["", -1],
    ["", 2.5],
    ["", 21],
    ["", 1000],
    ["", NaN],
    ["", null],
    ["", true],
    ["", "abc"],
    ["", ""],
    ["", {}],
  ])("args[4..] %j is the default depth 4", (tail) => {
    expect(depthRun(createEngine(), 9, tail)).toEqual({ arrays: 4, end: "NTD" });
  });

  it("the depth is per call: the persistent __CC3 does not keep an earlier one", () => {
    const engine = createEngine();
    expect(depthRun(engine, 9, ["", 2])).toEqual({ arrays: 2, end: "NTD" });
    expect(depthRun(engine, 9, [])).toEqual({ arrays: 4, end: "NTD" });
    expect(depthRun(engine, 9, ["", 7])).toEqual({ arrays: 7, end: "NTD" });
    expect(depthRun(engine, 9, ["", "junk"])).toEqual({ arrays: 4, end: "NTD" });
  });

  it("applies to logged values as to the result", () => {
    const r = createEngine().run(`console.log(${nestedArrays(9)}); 1`, { tail: ["", 3] });
    expectOneDoneLine(r);
    expect(renderedDepth(r.logs[0].parts[0])).toEqual({ arrays: 3, end: "NTD" });
  });
});

// doScript damages an emoji, a lone surrogate and a NUL in an argument, so strings travel encoded
// (CC3-F35).
describe("es engine script: encoded arguments", () => {
  const cp = String.fromCodePoint;
  const E = cp(0x1f600);

  it.for([
    ["an emoji in a string", `"a${E}b"`, `a${E}b`],
    ["an emoji in a comment", `"x" // ${E}`, "x"],
    ["a % literal", `"%E0" + 5 % 3`, "%E02"],
    ["a lone surrogate and a NUL", `"a${cp(0xd83d)}\0b"`, `a${cp(0xd83d)}\0b`],
  ] as const)("%s", REGRESSION, ([, code, want]) => {
    const r = createEngine().run(code);
    expectOneDoneLine(r);
    expect(r.done).toEqual({ t: "done", ok: true, result: { dataType: "STRING", response: want } });
  });

  it("an emoji in the init script reaches the command", REGRESSION, () => {
    const r = createEngine().run("e + e", { init: `var e = "${E}";` });
    expectOneDoneLine(r);
    expect(r.done.result).toEqual({ dataType: "STRING", response: E + E });
  });

  it("the bridge path is decoded", () => {
    const engine = createEngine();
    engine.run("1", { raw: [encodeArg("C:/t%mp/b.txt"), "", "1", false] });
    expect(engine.paths).toEqual(["C:/t%mp/b.txt"]);
  });

  it.for([
    ["the code", ["bridge.txt", "", "5 % 3", false]],
    ["the init script", ["bridge.txt", "%zz", "1", false]],
  ] as const)("%s not encoded, with a stray %%: one error done line", ([, raw]) => {
    const r = createEngine().run("", { raw: [...raw] });
    expectOneDoneLine(r);
    expect(r.done).toMatchObject({
      ok: false,
      error: { dataType: "ERROR", response: { name: "Error", message: ARG_DAMAGED } },
    });
    expect(r.logs).toEqual([]);
  });

  // The host reads no file at such a path, so the command must not run. The host's own check
  // reports it.
  it.for([
    ["will not decode", "C:/100%/b.txt"],
    ["is empty", ""],
    ["is a number", 5],
    ["is null", null],
  ] as const)("a bridge path that %s: nothing opened, no line written", ([, path]) => {
    const engine = createEngine();
    const r = engine.run("", { raw: [path, "", "1", false] });
    expect(r.lines).toEqual([]);
    expect(engine.paths).toEqual([]);
  });
});

// ExtendScript's UTF-8 File drops a whole write that holds a lone surrogate or a code point from
// U+40000 up.
describe("es engine script: ASCII bridge lines", () => {
  const cp = String.fromCodePoint;
  const awkward = `a${cp(0x1f600)}${cp(0xe0067)}${String.fromCharCode(0xd83d)}${cp(0x4e2d, 0xe9, 0x2028)}b`;

  it(
    "a value and a log holding anything at all: ASCII lines that parse back exactly",
    REGRESSION,
    () => {
      const r = createEngine().run(
        `console.log(${JSON.stringify(awkward)}); ${JSON.stringify(awkward)}`,
      );
      expectOneDoneLine(r);
      for (const line of r.lines) expect(line).toMatch(/^[\x20-\x7e]*$/);
      expect(r.logs[0].parts[0]).toEqual({ dataType: "STRING", response: awkward });
      expect(r.done.result).toEqual({ dataType: "STRING", response: awkward });
    },
  );

  it("an object key holding one is escaped too", () => {
    const r = createEngine().run(`var o = {}; o[${JSON.stringify(awkward)}] = 1; o`);
    expectOneDoneLine(r);
    expect(r.lines[0]).toMatch(/^[\x20-\x7e]*$/);
    expect(r.done.result).toMatchObject({ response: { [awkward]: { response: 1 } } });
  });

  it("a serializer that writes raw lines (an older plugin's) is rebuilt", REGRESSION, () => {
    const engine = createEngine();
    engine.run("1");
    // An older plugin's serializer has no version.
    vm.runInContext("var C = $.global.__CC3; delete C.version;", engine.context);
    vm.runInContext(
      'C.stringify = function () { return \'{"t":"done","ok":true}\' + String.fromCharCode(233); };',
      engine.context,
    );
    const r = engine.run(JSON.stringify(awkward));
    expectOneDoneLine(r);
    expect(r.lines[0]).toMatch(/^[\x20-\x7e]*$/);
  });

  it("an older plugin's enum map, without the one-value enums, is rebuilt", REGRESSION, () => {
    const engine = createEngine();
    engine.run("1");
    const stale = "var C = $.global.__CC3; delete C.version; C.enumMap = { stale: 1 };";
    vm.runInContext(stale, engine.context);
    expectOneDoneLine(engine.run("1"));
    const C = vm.runInContext("$.global.__CC3", engine.context);
    expect(C.version).toBe(ES_ENGINE_VERSION);
    expect(C.enumMap).toBeNull();
    vm.runInContext("$.global.__CC3.enumMap = { kept: 1 };", engine.context);
    engine.run("1");
    expect(vm.runInContext("$.global.__CC3.enumMap", engine.context)).toEqual({ kept: 1 });
  });
});

// The engine lives as long as InDesign runs, so a command that overwrites the global
// unescape must not break the decoding of later commands.
describe("es engine script: the captured unescape", () => {
  const E = String.fromCodePoint(0x1f600);
  const emojiCommand = `"a${E}%b"`;

  it.for([
    ["set to null", "unescape = null; 1"],
    ["replaced by a function returning garbage", 'unescape = function () { return "garbage"; }; 1'],
    ["deleted from $.global", "$.global.unescape = undefined; 1"],
  ])("unescape %s: a later command with an emoji still runs", REGRESSION, ([, sabotage]) => {
    const engine = createEngine();
    expectOneDoneLine(engine.run(sabotage));
    const r = engine.run(emojiCommand);
    expectOneDoneLine(r);
    expect(r.done).toEqual({
      t: "done",
      ok: true,
      result: { dataType: "STRING", response: `a${E}%b` },
    });
  });

  it("the reset flag keeps the captured one", () => {
    const engine = createEngine();
    engine.run("unescape = null; 1");
    engine.run("1", { reset: true });
    expect(engine.run(emojiCommand).done).toMatchObject({ ok: true });
  });

  it("an engine with no captured one (an older plugin's) takes the global one", () => {
    const engine = createEngine();
    engine.run("1");
    vm.runInContext("$.global.__cc3Unescape = undefined;", engine.context);
    const r = engine.run(emojiCommand);
    expect(r.done).toMatchObject({ ok: true, result: { response: `a${E}%b` } });
  });

  it("no captured one and no global one: one error done line, nothing runs", () => {
    const engine = createEngine();
    engine.run("1");
    vm.runInContext("$.global.__cc3Unescape = undefined; unescape = null;", engine.context);
    const r = engine.run('console.log("ran"); 1');
    expectOneDoneLine(r);
    expect(r.logs).toEqual([]);
    expect(r.done).toMatchObject({
      ok: false,
      error: { dataType: "ERROR", response: { name: "Error", message: ARG_NO_DECODER } },
    });
  });
});

// args[6] is the last line taken by Babel's helpers; an error up to there is reported without a
// line. V8 errors have no `source` or `line`, so the command sets them itself, `source`
// to the command's code.
describe("es engine script: the helper preamble's end line", () => {
  const throwAt = (line: number) =>
    [
      'var e = new Error("x"); e.source = $.global.__CC3.codeSrc;',
      "",
      `e.line = ${line};`,
      "throw e;",
    ].join("\n");
  const lineOf = (r: EsRun) => {
    expectOneDoneLine(r);
    expect(r.done.ok).toBe(false);
    return (r.done.error?.response as { line?: number } | undefined)?.line;
  };

  it.for([
    [1, 1, undefined],
    [1, 2, 2],
    [2, 2, undefined],
    [2, 1, undefined],
    [2, 3, 3],
  ] as const)("helpers to line %i: an error on line %i has line %j", ([end, line, want]) => {
    expect(lineOf(createEngine().run(throwAt(line), { tail: ["", 4, end] }))).toBe(want);
  });

  it("takes the end line's string form too", () => {
    expect(lineOf(createEngine().run(throwAt(1), { tail: ["", 4, "1"] }))).toBeUndefined();
    expect(lineOf(createEngine().run(throwAt(2), { tail: ["", 4, "1"] }))).toBe(2);
  });

  it.for([
    [],
    ["", 4],
    ["", 4, 0],
    ["", 4, -1],
    ["", 4, 1.5],
    ["", 4, NaN],
    ["", 4, Infinity],
    ["", 4, "Infinity"],
    ["", 4, 5],
    ["", 4, 99],
    ["", 4, null],
    ["", 4, true],
    ["", 4, "abc"],
    ["", 4, ""],
    ["", 4, {}],
  ])("args[4..] %j: no preamble, the line is kept", (tail) => {
    expect(lineOf(createEngine().run(throwAt(1), { tail }))).toBe(1);
  });

  it("the end line is per call: the persistent __CC3 does not keep an earlier one", () => {
    const engine = createEngine();
    expect(lineOf(engine.run(throwAt(1), { tail: ["", 4, 1] }))).toBeUndefined();
    expect(lineOf(engine.run(throwAt(1), { tail: ["", 4] }))).toBe(1);
    expect(lineOf(engine.run(throwAt(1), { tail: ["", 4, 1] }))).toBeUndefined();
    expect(lineOf(engine.run(throwAt(1), { tail: ["", 4, "junk"] }))).toBe(1);
  });

  it("an Error value in the preamble renders with no line, one past it with its line", () => {
    const value = (line: number) =>
      [`var e = new Error("v"); e.source = $.global.__CC3.codeSrc; e.line = ${line};`, "e"].join(
        "\n",
      );
    const engine = createEngine();
    const at = (line: number) => {
      const r = engine.run(value(line), { tail: ["", 4, 1] });
      expectOneDoneLine(r);
      expect(r.done.result?.dataType).toBe("ERROR");
      return (r.done.result?.response as { line?: number } | undefined)?.line;
    };
    expect(at(1)).toBeUndefined();
    expect(at(2)).toBe(2);
  });

  it("the engine with no decoder still ends in one error done line", () => {
    const engine = createEngine();
    engine.run("1");
    vm.runInContext("$.global.__cc3Unescape = undefined; unescape = null;", engine.context);
    const r = engine.run(throwAt(1), { tail: ["", 4, 1] });
    expectOneDoneLine(r);
    expect(r.done).toMatchObject({ ok: false, error: { response: { message: ARG_NO_DECODER } } });
  });

  it("an older plugin's serializer, with no end line, is rebuilt", () => {
    const engine = createEngine();
    engine.run("1");
    // An older userLine, which does not skip the helpers' lines.
    vm.runInContext(
      `var C = $.global.__CC3; delete C.helperEnd; delete C.version;
       C.userLine = function (e) { return e && e.source === C.codeSrc ? e.line : undefined; };`,
      engine.context,
    );
    expect(lineOf(engine.run(throwAt(1), { tail: ["", 4, 1] }))).toBeUndefined();
  });
});

// V8 lacks ExtendScript's own classes (File, Folder, XML, UnitValue, Reflection). The serializer
// goes by constructor name, so stand-ins with the same names are enough. A V8 getter stands in for
// a property that throws.
describe("es engine script: more value types", () => {
  const result = (code: string, engine = createEngine()) => {
    const r = engine.run(code);
    expectOneDoneLine(r);
    expect(r.done.ok).toBe(true);
    return r.done.result;
  };
  const shimmed = () => {
    const engine = createEngine();
    vm.runInContext("this.Map = undefined; this.Set = undefined;", engine.context);
    return engine;
  };
  const N = (response: number) => ({ dataType: "NUMBER", response });
  const S = (response: string) => ({ dataType: "STRING", response });
  const NTD = { dataType: "NTD", response: "NESTING TOO DEEP" };

  it.for([
    ["NaN", "NaN"],
    ["1/0", "Infinity"],
    ["-1/0", "-Infinity"],
    ["new Number(NaN)", "NaN"],
  ])("%s is a NUMBER by name, not null", ([code, name]) => {
    expect(result(code)).toEqual({ dataType: "NUMBER", response: name });
  });

  it("a finite number stays a number", () => {
    expect(result("-2.5")).toEqual(N(-2.5));
  });

  describe("the Map and Set shims, marked as polyfills", () => {
    it("a Map shim is a MAP of its entries, in order", () => {
      expect(result("new Map([['a', 1], [2, [true]]])", shimmed())).toEqual({
        dataType: "MAP",
        polyfill: true,
        response: [
          [S("a"), N(1)],
          [N(2), { dataType: "ARRAY", response: [{ dataType: "BOOLEAN", response: true }] }],
        ],
      });
    });

    it("a Set shim is a SET of its values", () => {
      expect(result("new Set([1, 'a', 1])", shimmed())).toEqual({
        dataType: "SET",
        polyfill: true,
        response: [N(1), S("a")],
      });
    });

    it("a Map and a Set count against the depth guard", () => {
      const r = shimmed().run("new Map([[1, new Set([[1]])]])", { tail: ["", 2] });
      expect(r.done.result).toEqual({
        dataType: "MAP",
        polyfill: true,
        response: [[N(1), { dataType: "SET", polyfill: true, response: [NTD] }]],
      });
    });

    it("an object named Map that is not the shim is not a MAP (negative)", () => {
      expect(result("function Map() { this.a = 1; } new Map()", shimmed())).toEqual({
        dataType: "OBJECT",
        className: "Map",
        response: { a: N(1) },
      });
    });

    it("a shim with its arrays broken is not a MAP (negative)", () => {
      expect(result("var m = new Map(); m._k = null; m", shimmed())).toMatchObject({
        dataType: "OBJECT",
        className: "Map",
      });
    });
  });

  describe("polyfill marks", () => {
    it("a function the installer added is marked; the engine's own is not", () => {
      expect(result("[Map, [].map]", shimmed())).toEqual({
        dataType: "ARRAY",
        response: [
          { dataType: "FUNCTION", response: { name: "Map" }, polyfill: true },
          { dataType: "FUNCTION", response: { name: "map" } },
        ],
      });
    });

    it("a user's own patch, added after the first run, is not marked (negative)", () => {
      const engine = shimmed();
      engine.run("1");
      expect(result("Array.prototype.mine = function mine() {}; [].mine", engine)).toEqual({
        dataType: "FUNCTION",
        response: { name: "mine" },
      });
    });

    it("the marks outlive :reset, as the patches do", () => {
      const engine = shimmed();
      engine.run("1");
      const r = engine.run("Map", { reset: true });
      expect(r.done.result).toMatchObject({ dataType: "FUNCTION", polyfill: true });
    });

    it("a mark list that is not an array marks nothing and breaks nothing (negative)", () => {
      const engine = shimmed();
      engine.run("1");
      vm.runInContext("$.global.__cc3Polyfills = 'x';", engine.context);
      expect(result("Map", engine)).toEqual({ dataType: "FUNCTION", response: { name: "Map" } });
    });
  });

  describe("class instances", () => {
    it("one with fields walks as an OBJECT carrying its class", () => {
      expect(result("function Foo() { this.a = 1; } new Foo()")).toEqual({
        dataType: "OBJECT",
        className: "Foo",
        response: { a: N(1) },
      });
    });

    it("a plain object carries no class name (negative)", () => {
      expect(result("({ a: 1 })")).toEqual({ dataType: "OBJECT", response: { a: N(1) } });
    });

    it("one with no fields is an INSTANCE of its class", () => {
      expect(result("function Socket() {} new Socket()")).toEqual({
        dataType: "INSTANCE",
        response: { className: "Socket" },
      });
    });

    it("an INSTANCE keeps its text when that says more than [object Class]", () => {
      const code =
        "function Font() {} Font.prototype.toString = function () { return 'Tahoma:12'; }; new Font()";
      expect(result(code)).toEqual({
        dataType: "INSTANCE",
        response: { className: "Font", text: "Tahoma:12" },
      });
    });

    it("an INSTANCE whose toString throws still renders", () => {
      const code =
        "function Bad() {} Bad.prototype.toString = function () { throw new Error('t'); }; new Bad()";
      expect(result(code)).toMatchObject({ dataType: "INSTANCE", response: { className: "Bad" } });
    });

    it("one with fields counts against the depth guard", () => {
      const r = createEngine().run("function Foo() { this.a = 1; } [[new Foo()]]", {
        tail: ["", 2],
      });
      expect(r.done.result).toEqual({
        dataType: "ARRAY",
        response: [{ dataType: "ARRAY", response: [NTD] }],
      });
    });
  });

  describe("File and Folder, hardened", () => {
    const file = (body: string) => result(`var f = new File("x"); ${body}; f`, createEngine());

    it("a File is its fsName", () => {
      expect(file("f.fsName = 'C:\\\\a.txt'")).toEqual({ dataType: "FILE", response: "C:\\a.txt" });
    });

    it("an fsName that throws falls back to the File's text", () => {
      const r = file(
        "Object.defineProperty(f, 'fsName', { get: function () { throw new Error('gone'); } });" +
          "f.toString = function () { return '~/a.txt'; }",
      );
      expect(r).toEqual({ dataType: "FILE", response: "~/a.txt" });
    });

    it("an fsName that is null and a text that says nothing is the bare INSTANCE", () => {
      expect(file("f.fsName = null")).toEqual({
        dataType: "INSTANCE",
        response: { className: "File" },
      });
    });

    it("an object that only calls itself File is not one (negative)", () => {
      expect(result("function File() { this.a = 1; } new File()")).toMatchObject({
        dataType: "OBJECT",
        className: "File",
      });
    });

    it.for(["Folder", "UnitValue"])(
      "an object that only calls itself %s is not one (negative)",
      (name) => {
        expect(result(`function ${name}() { this.a = 1; } new ${name}()`)).toMatchObject({
          dataType: "OBJECT",
        });
      },
    );
  });

  describe("Reflection", () => {
    const FAKES = `
      function ReflectionInfo(name, type, dataType) {
        this.name = name; this.type = type; this.dataType = dataType;
        this.description = ""; this.help = null; this.isCollection = false;
        this.arguments = [];
      }
      function Reflection() {
        this.name = "Thing"; this.description = "A thing."; this.help = "";
        this.sampleCode = null; this.sampleFile = null;
        this.properties = [new ReflectionInfo("size", "readonly", "number")];
        var m = new ReflectionInfo("move", "method", "Thing");
        var arg = new ReflectionInfo("to", "argument", "Array of Number");
        arg.arguments = [arg];
        m.arguments = [arg];
        this.methods = [m];
        this.staticProperties = []; this.staticMethods = [];
      }
      Reflection.prototype.find = function () {};
    `;
    const info = (name: string, type: string, dataType: string, extra = {}) => ({
      dataType: "REFLINFO",
      response: {
        name,
        type,
        dataType,
        members: { isCollection: { dataType: "BOOLEAN", response: false }, ...extra },
      },
    });

    it("a Reflection is a tree of its members; empty and null ones left out", () => {
      expect(result(`${FAKES} new Reflection()`)).toEqual({
        dataType: "REFLECTION",
        response: {
          name: "Thing",
          members: {
            description: S("A thing."),
            properties: { dataType: "ARRAY", response: [info("size", "readonly", "number")] },
            methods: {
              dataType: "ARRAY",
              response: [
                info("move", "method", "Thing", {
                  arguments: {
                    dataType: "ARRAY",
                    // An argument's own arguments are not followed.
                    response: [info("to", "argument", "Array of Number")],
                  },
                }),
              ],
            },
            staticProperties: { dataType: "ARRAY", response: [] },
            staticMethods: { dataType: "ARRAY", response: [] },
          },
        },
      });
    });

    it("a ReflectionInfo alone is a REFLINFO", () => {
      expect(result(`${FAKES} new ReflectionInfo("size", "readonly", "number")`)).toEqual(
        info("size", "readonly", "number"),
      );
    });

    it("a member that throws is that member's error, not the result's", () => {
      const code = `${FAKES} var r = new Reflection();
        Object.defineProperty(r, "methods", { get: function () { throw new Error("gone"); } });
        Object.defineProperty(r.properties[0], "dataType", { get: function () { throw new Error("x"); } });
        r`;
      const got = result(code) as {
        response: { members: Record<string, { dataType: string; response: unknown }> };
      };
      expect(got.response.members.methods).toEqual({ dataType: "UKN", response: "Error: gone" });
      expect(got.response.members.properties).toEqual({
        dataType: "ARRAY",
        response: [
          {
            ...info("size", "readonly", "number"),
            response: { ...info("size", "readonly", "number").response, dataType: "" },
          },
        ],
      });
    });

    it("a list that is not an array is left out", () => {
      const got = result(`${FAKES} var r = new Reflection(); r.methods = 7; r`) as {
        response: { members: Record<string, unknown> };
      };
      expect(got.response.members.methods).toBeUndefined();
      expect(got.response.members.properties).toBeDefined();
    });

    it("a Reflection counts as one level of the depth guard, however deep its own tree", () => {
      const r = createEngine().run(`${FAKES} [new Reflection()]`, { tail: ["", 2] });
      expect(r.done.result).toMatchObject({
        dataType: "ARRAY",
        response: [{ dataType: "REFLECTION", response: { name: "Thing" } }],
      });
      const deep = createEngine().run(`${FAKES} [[new Reflection()]]`, { tail: ["", 2] });
      expect(deep.done.result).toEqual({
        dataType: "ARRAY",
        response: [{ dataType: "ARRAY", response: [NTD] }],
      });
    });

    it("an object that only calls itself Reflection is not one (negative)", () => {
      expect(result("function Reflection() { this.a = 1; } new Reflection()")).toMatchObject({
        dataType: "OBJECT",
        className: "Reflection",
      });
    });
  });

  it("a field that throws is that field's error", () => {
    const code =
      "var o = { a: 1 }; Object.defineProperty(o, 'b', { enumerable: true, get: function () { throw { toString: function () { throw 1; } }; } }); o";
    expect(result(code)).toEqual({
      dataType: "OBJECT",
      response: { a: N(1), b: { dataType: "UKN", response: "Error: [object Object]" } },
    });
  });

  it("an older plugin's serializer, without these types, is rebuilt", () => {
    const engine = createEngine();
    engine.run("1");
    vm.runInContext(
      "delete $.global.__CC3.reflection; delete $.global.__CC3.version;",
      engine.context,
    );
    expect(result("NaN", engine)).toEqual({ dataType: "NUMBER", response: "NaN" });
  });
});
