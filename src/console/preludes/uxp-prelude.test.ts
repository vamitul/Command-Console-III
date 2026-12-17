import { promiseHooks } from "node:v8";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { UXP_ENGINE, UXP_STACK_FN } from "./uxp-prelude";
import { ARG_DAMAGED, encodeArg } from "../script-args";
import type { Envelope, ExecuteLogEntry } from "../../../types/messages";
import { nestedArrays, renderedDepth } from "../../../test/support/depth";
import { THROWN_VALUES } from "../../../test/support/thrown-values";
import { fakeIndesign, type FakeDoScript } from "../../../test/support/fake-uxp-dom";
import { UXP_STACKS } from "../../../test/support/uxp-stacks";

interface RunOutput {
  logs: ExecuteLogEntry[];
  done: { ok: boolean; result?: Envelope; error?: Envelope };
}

interface EngineOptions {
  /**
   * args[4]: the undo name; "" turns undo per command off. Absent: only four arguments are sent.
   */
  undoName?: unknown;
  doScript?: FakeDoScript;
  /** args[5..]: the nesting depth and what follows it. Absent: no args[5]. */
  depthArgs?: unknown[];
  /**
   * args[7..]: "sync" for a command, then for an init, that does not await. Ignored with
   * depthArgs. Absent: no args[7], so the body is async.
   */
  awaits?: unknown[];
  /** Whether the write with this index (from 0) throws, as when the file is locked. */
  refuse?: (write: number) => boolean;
  /** The bridge file before the run. Absent: there is no file. */
  initial?: string;
  allowNoDone?: boolean;
  /**
   * script.args as given, not encoded, in place of init, code and undoName: what a caller other
   * than runScript might send.
   */
  rawArgs?: unknown[];
}

const writes: { path: string; data: string; flag: unknown; refused: boolean }[] = [];
let reads = 0;

/**
 * UXP's fs as measured. There is no appendFileSync. With flag "a" writeFileSync appends,
 * creating the file; without it (or with `flags`) it overwrites. A missing file throws on read.
 */
function fakeFs(initial: string | undefined, refuse: (write: number) => boolean) {
  let file: string | undefined = initial;
  writes.length = 0;
  reads = 0;
  return {
    get content() {
      return file ?? "";
    },
    fs: {
      readFileSync: () => {
        reads++;
        if (file === undefined) throw new Error("no such file or directory");
        return file;
      },
      writeFileSync: (path: string, data: string, opts?: { flag?: unknown }) => {
        const refused = refuse(writes.length);
        writes.push({ path, data, flag: opts?.flag, refused });
        if (refused) throw new Error("resource busy or locked");
        file = opts?.flag === "a" ? (file ?? "") + data : data;
      },
    },
  };
}

/**
 * Runs the engine script with shims for `require`, then parses the bridge lines back. The script
 * runs as an async function, as UXPSCRIPT runs it.
 */
async function runEngine(
  init: string,
  code: string,
  {
    undoName,
    doScript,
    depthArgs: depthGiven,
    awaits,
    refuse = () => false,
    initial,
    allowNoDone,
    rawArgs,
  }: EngineOptions = {},
): Promise<RunOutput> {
  const bridge = fakeFs(initial, refuse);
  const depthArgs = depthGiven ?? (awaits !== undefined ? [4, 0, ...awaits] : undefined);
  const enc = (v: unknown) => (typeof v === "string" ? encodeArg(v) : v);
  const args =
    depthArgs !== undefined
      ? ["C:/bridge.txt", init, code, false, undoName ?? "", ...depthArgs]
      : undoName === undefined
        ? ["C:/bridge.txt", init, code, false]
        : ["C:/bridge.txt", init, code, false, undoName];
  const shims: Record<string, unknown> = {
    fs: bridge.fs,
    uxp: {
      script: { args: rawArgs ?? args.map((v, i) => (i === 3 || i >= 5 ? v : enc(v))) },
    },
    indesign: fakeIndesign({ doScript }),
  };
  const fakeRequire = (mod: string): unknown => {
    if (!(mod in shims)) throw new Error("Unexpected require: " + mod);
    return shims[mod];
  };

  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
    ...args: string[]
  ) => (require: unknown) => Promise<void>;
  await new AsyncFunction("require", UXP_ENGINE)(fakeRequire);

  const logs: ExecuteLogEntry[] = [];
  let done: RunOutput["done"] | null = null;
  for (const line of bridge.content.split("\n")) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line) as
      | { t: "log"; entry: ExecuteLogEntry }
      | ({ t: "done" } & RunOutput["done"]);
    if (msg.t === "log") logs.push(msg.entry);
    else if (done) throw new Error("Engine script sent more than one done line");
    else {
      done = { ok: msg.ok, result: msg.result, error: msg.error };
      if ("toasts" in msg) (done as { toasts?: unknown }).toasts = msg.toasts;
    }
  }
  if (!done && !allowNoDone) throw new Error("Engine script never sent a done line");
  return { logs, done: done as RunOutput["done"] };
}

describe("uxp engine script (executed for real)", () => {
  it("echoes a bare expression REPL-style (return-wrap compile)", async () => {
    const { done } = await runEngine("", "1 + 1");
    expect(done.ok).toBe(true);
    expect(done.result).toEqual({ dataType: "NUMBER", response: 2 });
  });

  it("echoes via explicit return when the code is statements (fallback compile)", async () => {
    const { done } = await runEngine("", "const x = 20; return x * 2;");
    expect(done.ok).toBe(true);
    expect(done.result).toEqual({ dataType: "NUMBER", response: 40 });
  });

  it("supports top-level await in user code", async () => {
    const { done } = await runEngine("", "await Promise.resolve('done')");
    expect(done.ok).toBe(true);
    expect(done.result).toEqual({ dataType: "STRING", response: "done" });
  });

  it("streams console.log calls as bridge log lines with serialized parts", async () => {
    const { logs, done } = await runEngine("", "console.log('a', { b: 1 });");
    expect(done.ok).toBe(true);
    expect(logs).toHaveLength(1);
    expect(logs[0].level).toBe("log");
    expect(logs[0].parts[0]).toEqual({ dataType: "STRING", response: "a" });
    expect(logs[0].parts[1]).toEqual({
      dataType: "OBJECT",
      response: { b: { dataType: "NUMBER", response: 1 } },
    });
  });

  it("serializes a thrown error into the done line instead of throwing", async () => {
    const { done } = await runEngine("", "throw new Error('boom');");
    expect(done.ok).toBe(false);
    expect(done.error?.dataType).toBe("ERROR");
    const response = done.error?.response as { name: string; message: string };
    expect(response.name).toBe("Error");
    expect(response.message).toBe("boom");
  });

  it("reports a user syntax error as a done line (never an uncaught throw)", async () => {
    const { done } = await runEngine("", "const ((");
    expect(done.ok).toBe(false);
    const response = done.error?.response as { name: string };
    expect(response.name).toBe("SyntaxError");
  });

  it("makes init-script var declarations visible to user code", async () => {
    const { done } = await runEngine("var greeting = 'hi';", "greeting");
    expect(done.result).toEqual({ dataType: "STRING", response: "hi" });
  });

  it("exposes app (from require('indesign')) to user code", async () => {
    const { done } = await runEngine("", "app.name");
    expect(done.result).toEqual({ dataType: "STRING", response: "FakeInDesign" });
  });

  it("warns but still runs user code when the init script throws", async () => {
    const { logs, done } = await runEngine("throw new Error('bad init');", "42");
    expect(done.ok).toBe(true);
    expect(done.result).toEqual({ dataType: "NUMBER", response: 42 });
    expect(logs).toHaveLength(1);
    expect(logs[0].level).toBe("warn");
    expect(logs[0].parts[0].response).toContain("bad init");
  });

  it("guards against deep nesting with an NTD marker", async () => {
    const { done } = await runEngine("", "({ a: { b: { c: { d: { e: 1 } } } } })");
    expect(done.ok).toBe(true);
    expect(JSON.stringify(done.result)).toContain("NESTING TOO DEEP");
  });

  describe("the nesting-depth guard", () => {
    const depthRun = async (code: string, depthArgs?: unknown[]) =>
      renderedDepth((await runEngine("", code, { depthArgs })).done.result);

    it.for([
      [2, 2],
      [4, 4],
      [6, 6],
      [20, 20],
    ])("args[5] = %j renders %j levels, then NTD", async ([d, arrays]) => {
      expect(await depthRun(nestedArrays(25), [d])).toEqual({ arrays, end: "NTD" });
    });

    it("a value exactly maxDepth deep renders whole", async () => {
      expect(await depthRun(nestedArrays(6), [6])).toEqual({ arrays: 6, end: "NUMBER" });
    });

    it("takes the depth's string form too", async () => {
      expect(await depthRun(nestedArrays(9), ["6"])).toEqual({ arrays: 6, end: "NTD" });
    });

    it.for([
      undefined,
      [],
      [0],
      [-1],
      [2.5],
      [21],
      [1000],
      [NaN],
      [null],
      [true],
      ["abc"],
      [""],
      [{}],
    ])("args[5..] %j is the default depth 4", async (depthArgs) => {
      expect(await depthRun(nestedArrays(9), depthArgs)).toEqual({ arrays: 4, end: "NTD" });
    });

    it("guards objects and logged values too", async () => {
      const { done, logs } = await runEngine(
        "",
        `console.log(${nestedArrays(9)}); return { a: { b: { c: 1 } } }`,
        { depthArgs: [2] },
      );
      expect(renderedDepth(logs[0].parts[0])).toEqual({ arrays: 2, end: "NTD" });
      expect(done.result).toEqual({
        dataType: "OBJECT",
        response: {
          a: {
            dataType: "OBJECT",
            response: { b: { dataType: "NTD", response: "NESTING TOO DEEP" } },
          },
        },
      });
    });
  });

  it("shows an instance whose fields are prototype getters as a tree of them", async () => {
    // Shaped like an awaited File: no own keys, every field a getter on a shared base, and a
    // toString that returns JSON.
    const { done } = await runEngine(
      "",
      "class Entry { get name() { return 'a.indd'; } get nativePath() { return '/docs/a.indd'; }" +
        " get isFile() { return false; } toString() { return '{}'; } }" +
        "class FakeFile extends Entry { get isFile() { return true; } read() {} }" +
        "return new FakeFile();",
    );
    expect(done.ok).toBe(true);
    expect(done.result).toEqual({
      dataType: "OBJECT",
      className: "FakeFile",
      response: {
        isFile: { dataType: "BOOLEAN", response: true },
        name: { dataType: "STRING", response: "a.indd" },
        nativePath: { dataType: "STRING", response: "/docs/a.indd" },
      },
    });
  });

  it("keeps an instance with no fields at all, only methods, an INSTANCE: its class and text", async () => {
    const { done } = await runEngine(
      "",
      "class FakeFile { toString() { return '/docs/a.indd'; } } return new FakeFile();",
    );
    expect(done.ok).toBe(true);
    expect(done.result).toEqual({
      dataType: "INSTANCE",
      response: { className: "FakeFile", text: "/docs/a.indd" },
    });
  });

  it("keeps a genuinely empty plain object as an empty OBJECT tree", async () => {
    const { done } = await runEngine("", "({})");
    expect(done.ok).toBe(true);
    expect(done.result).toEqual({ dataType: "OBJECT", response: {} });
  });

  it("omits the stack for a returned (not thrown) Error value", async () => {
    const { done } = await runEngine("", "Error('data not failure')");
    expect(done.ok).toBe(true);
    expect(done.result?.dataType).toBe("ERROR");
    const response = done.result?.response as { message: string; stack?: string };
    expect(response.message).toBe("data not failure");
    expect(response.stack).toBeUndefined();
  });

  // The fake DOM values are shaped like the real ones.
  const result = async (code: string) => {
    const { done } = await runEngine("", code);
    expect(done.ok).toBe(true);
    return done.result;
  };
  const COLLECTION = (response: string) => ({ dataType: "COLLECTION", response });
  const NATIVE = (response: string) => ({ dataType: "NATIVE", response });

  it("renders a collection as Class (n)", { tags: ["regression"] }, async () => {
    expect(await result("app.activeDocument.pages")).toEqual(COLLECTION("Pages (3)"));
    expect(await result("app.documents")).toEqual(COLLECTION("Documents (1)"));
  });

  it("renders an empty collection as Class (0)", async () => {
    expect(await result("app.activeDocument.rectangles")).toEqual(COLLECTION("Rectangles (0)"));
  });

  it("renders natives by class, everyItem() included", async () => {
    expect(await result("app")).toEqual(NATIVE("Application"));
    expect(await result("app.activeDocument")).toEqual(NATIVE("Document"));
    expect(await result("app.activeDocument.pages.item(0)")).toEqual(NATIVE("Page"));
    expect(await result("app.activeDocument.documentPreferences")).toEqual(
      NATIVE("DocumentPreference"),
    );
    expect(await result("app.activeDocument.pages.everyItem()")).toEqual(NATIVE("Page"));
  });

  it("shows a DOM class prototype and the DOM base as NATIVE, reading none of their getters", async () => {
    // A prototype's getter, called with the prototype as `this`, crashes InDesign. The
    // `length` getter counts its calls while the prototypes are logged.
    const code = [
      "const P = Object.getPrototypeOf(app.activeDocument.pages);",
      "let L = P; while (!Object.getOwnPropertyDescriptor(L, 'length')) L = Object.getPrototypeOf(L);",
      "const d = Object.getOwnPropertyDescriptor(L, 'length');",
      "let hits = 0;",
      "Object.defineProperty(L, 'length', { get() { hits++; return d.get.call(this); }, configurable: true });",
      "let base = app; while (Object.getPrototypeOf(base) !== Object.prototype) base = Object.getPrototypeOf(base);",
      "try { console.log(P, L, Object.getPrototypeOf(app), base); }",
      "finally { Object.defineProperty(L, 'length', d); }",
      "return hits;",
    ].join("\n");
    const { done, logs } = await runEngine("", code);
    expect(done.result).toEqual({ dataType: "NUMBER", response: 0 });
    expect(logs[0].parts).toEqual([
      NATIVE("Pages"),
      NATIVE("Collection"),
      NATIVE("Application"),
      NATIVE("DomBase"),
    ]);
  });

  it("still reads a real collection's length (negative)", async () => {
    expect(await result("app.activeDocument.pages")).toEqual(COLLECTION("Pages (3)"));
  });

  it("renders an invalid native as NATIVE without reading its throwing getters", async () => {
    expect(await result("app.activeDocument.pages.itemByName('nope')")).toEqual(NATIVE("Page"));
  });

  it("classifies DOM values nested in plain objects and arrays", async () => {
    expect(
      await result("({ p: app.activeDocument.pages, a: [app.activeDocument.pages.item(1)] })"),
    ).toEqual({
      dataType: "OBJECT",
      response: {
        p: COLLECTION("Pages (3)"),
        a: { dataType: "ARRAY", response: [NATIVE("Page")] },
      },
    });
  });

  it("serializes what a collection yields: length, everyItem().name", async () => {
    expect(await result("app.activeDocument.pages.length")).toEqual({
      dataType: "NUMBER",
      response: 3,
    });
    expect(await result("app.activeDocument.pages.everyItem().name")).toEqual({
      dataType: "ARRAY",
      response: ["1", "2", "3"].map((response) => ({ dataType: "STRING", response })),
    });
  });

  it("renders an Enumerator as ENUM with every class that equals() it", async () => {
    // StoryDirectionOptions.LEFT_TO_RIGHT is left out: it has the same name but another code.
    expect(await result("app.activeDocument.documentPreferences.pageBinding")).toEqual({
      dataType: "ENUM",
      response: "PageBindingOptions.LEFT_TO_RIGHT| PageTransitionDirectionOptions.LEFT_TO_RIGHT",
    });
  });

  it("renders an Enumerator no enumeration carries as [UnknownEnum].NAME", async () => {
    expect(await result("app.activeDocument.documentPreferences.mystery")).toEqual({
      dataType: "ENUM",
      response: "[UnknownEnum].MYSTERY",
    });
  });

  it("does not take a plain object with collection members for a collection", async () => {
    // It has the members of a collection, but not the DOM base.
    const r = await result(
      "({ length: 2, item() {}, everyItem() {}, toSpecifier() {}, constructor: { name: 'Pages' } })",
    );
    expect(r?.dataType).toBe("OBJECT");
    expect(Object.keys(r?.response as object)).toEqual([
      "length",
      "item",
      "everyItem",
      "toSpecifier",
      "constructor",
    ]);
  });

  it("does not take a class instance with prototype members for a DOM value", async () => {
    // Its members are on the prototype, as on a real DOM object, but there is no DOM base. So it is
    // a plain instance: its getter is a field, its methods are not.
    expect(
      await result(
        "class Pages { get length() { return 2; } item() {} everyItem() {} toSpecifier() {} } return new Pages();",
      ),
    ).toEqual({
      dataType: "OBJECT",
      className: "Pages",
      response: { length: { dataType: "NUMBER", response: 2 } },
    });
    expect(
      await result("class Enumerator { toString() { return 'X'; } } return new Enumerator();"),
    ).toEqual({ dataType: "INSTANCE", response: { className: "Enumerator", text: "X" } });
  });

  it("keeps a throwing getter to its own key", async () => {
    expect(
      await result(
        "({ ok: 1, bad: 0, get e() { throw new TypeError('g'); }, get odd() { throw Object.create(null); } })",
      ),
    ).toEqual({
      dataType: "OBJECT",
      response: {
        ok: { dataType: "NUMBER", response: 1 },
        bad: { dataType: "NUMBER", response: 0 },
        e: { dataType: "UKN", response: "TypeError: g" },
        odd: { dataType: "UKN", response: "Error: [object Object]" },
      },
    });
  });

  it("renders a collection whose parent was removed by its string form, as ES does", async () => {
    expect(await result("app.activeDocument.staleParagraphs")).toEqual({
      dataType: "UKN",
      response: "[object Paragraphs]",
    });
  });

  it("shows a collection whose length throws as that error, the command still ok", async () => {
    const top = await runEngine("", "app.activeDocument.brokenFrames");
    expect(top.done).toEqual({
      ok: true,
      result: { dataType: "UKN", response: "ReferenceError: Object is invalid" },
    });
    expect(await result("({ f: app.activeDocument.brokenFrames })")).toEqual({
      dataType: "OBJECT",
      response: { f: { dataType: "UKN", response: "ReferenceError: Object is invalid" } },
    });
  });

  // Whatever user code throws, one done line goes out.
  for (const c of THROWN_VALUES) {
    it(`survives throwing ${c.label}`, { tags: ["regression"] }, async () => {
      const { done } = await runEngine("", c.code);
      expect(done.ok).toBe(false);
      expect(done.error).toMatchObject({
        dataType: "ERROR",
        response: { name: c.name, message: c.message },
      });
    });
  }

  it("still reads a thrown Error's line from its stack", async () => {
    const { done } = await runEngine("", "const a = 1;\n\nthrow new TypeError('t');");
    expect(done.error?.response).toMatchObject({ name: "TypeError", message: "t", line: 3 });
  });

  it("reports an empty message as empty, not as the error's string", async () => {
    const { done } = await runEngine("", "throw new RangeError('');");
    expect(done.error?.response).toMatchObject({ name: "RangeError", message: "" });
  });
});

// The stack cleaner is spliced into the engine script as source; here it runs alone.
type Cleaned = { line?: number; stack?: string };
// eslint-disable-next-line no-implied-eval -- executing the cleaner source is the point of the test
const cleanStack = new Function("return " + UXP_STACK_FN)() as (
  stack: string,
  offset: number,
  initBase: number,
) => Cleaned;
const tidy = (c: Cleaned) => JSON.parse(JSON.stringify(c)) as Cleaned;
const site = "eval at <anonymous> (index0.js:201:12)";
const userFrame = (name: string, raw: number) => `    at ${name} (${site}, <anonymous>:${raw}:5)`;
const PLUMBING =
  "    at index0.js:220:28\n" +
  "    at e.exports._loadScript (uxp://uxp-internal/runtime_scripts_loader.js:2:21512)";

describe("uxp stack cleaner", () => {
  for (const c of UXP_STACKS) {
    it(`real stack: ${c.label}`, { tags: ["regression"] }, () => {
      expect(tidy(cleanStack(c.raw, c.offset, c.init !== undefined ? 2 : 0))).toEqual(c.want);
    });
  }

  it("no captured stack keeps a prelude or runtime frame", () => {
    for (const c of UXP_STACKS) {
      expect(cleanStack(c.raw, c.offset, c.init !== undefined ? 2 : 0).stack ?? "").not.toMatch(
        /index0\.js|uxp:\/\/|eval at|<anonymous>:/,
      );
    }
  });

  it("an empty stack gives no line and no stack", () => {
    expect(tidy(cleanStack("", 2, 0))).toEqual({});
  });

  it("a stack of plumbing and natives only gives nothing", () => {
    const raw = `Error: x\n    at new AsyncFunction (<anonymous>)\n${PLUMBING}`;
    expect(tidy(cleanStack(raw, 2, 0))).toEqual({});
  });

  it("text that is not a stack gives nothing", () => {
    for (const raw of [
      "garbage",
      "\n\n\n",
      "at",
      "    at ",
      "Error: <anonymous>:12:3",
      "    at x (<anonymous>:9:1)",
    ]) {
      expect(tidy(cleanStack(raw, 2, 0))).toEqual({});
    }
  });

  it("a message spanning lines is not read as frames", () => {
    const raw = `Error: first\nsecond <anonymous>:40:1\n    at fake (somewhere)\n${userFrame("b", 5)}\n${PLUMBING}`;
    expect(tidy(cleanStack(raw, 2, 0))).toEqual({ line: 3, stack: "    at b (line 3)" });
  });

  it("caps a long stack at 20 frames and says how many more", () => {
    const frames = Array.from({ length: 35 }, (_, i) => userFrame(`f${i}`, 3 + i));
    const { line, stack } = cleanStack(`Error: deep\n${frames.join("\n")}\n${PLUMBING}`, 2, 0);
    expect(line).toBe(1);
    const lines = (stack ?? "").split("\n");
    expect(lines).toHaveLength(21);
    expect(lines[0]).toBe("    at f0 (line 1)");
    expect(lines[19]).toBe("    at f19 (line 20)");
    expect(lines[20]).toBe("    ... 15 more");
  });

  it("keeps names with parens, colons, dots and angle brackets whole", () => {
    const raw = [
      "Error: p",
      userFrame("we(i)rd:name", 3),
      userFrame("Object.<anonymous>", 4),
      userFrame("new K", 5),
      userFrame("a (b) :c:", 6),
      userFrame("Object.eval", 7),
      PLUMBING,
    ].join("\n");
    expect(cleanStack(raw, 2, 0).stack).toBe(
      [
        "    at we(i)rd:name (line 1)",
        "    at Object.<anonymous> (line 2)",
        "    at new K (line 3)",
        "    at a (b) :c: (line 4)",
        "    at <top level> (line 5)",
      ].join("\n"),
    );
  });

  it("a native frame is kept only when user code called it", () => {
    const raw = [
      "SyntaxError: bad",
      "    at JSON.parse (<anonymous>)",
      userFrame("Object.eval", 3),
      "    at Array.forEach (<anonymous>)",
      PLUMBING,
    ].join("\n");
    expect(tidy(cleanStack(raw, 2, 0))).toEqual({
      line: 1,
      stack: "    at JSON.parse (native)\n    at <top level> (line 1)",
    });
  });

  it("code the command itself compiled is eval code, not a line of the command", () => {
    const raw = [
      "Error: in eval",
      `    at eval (eval at b (${site}, <anonymous>:4:3), <anonymous>:2:8)`,
      `    at eval (eval at <anonymous> (${site}, <anonymous>:5:1), <anonymous>:1:1)`,
      userFrame("b", 4),
      userFrame("Object.eval", 6),
      PLUMBING,
    ].join("\n");
    expect(tidy(cleanStack(raw, 2, 0))).toEqual({
      line: 2,
      stack: [
        "    at eval (eval code)",
        "    at eval (eval code)",
        "    at b (line 2)",
        "    at <top level> (line 4)",
      ].join("\n"),
    });
  });

  it("a lone top-level frame sends no stack, but the line", () => {
    const raw = `TypeError: t\n${userFrame("Object.eval", 9)}\n${PLUMBING}`;
    expect(tidy(cleanStack(raw, 2, 0))).toEqual({ line: 7 });
    const asyncOnly = `Error: t\n${userFrame("async Object.eval", 9)}`;
    expect(tidy(cleanStack(asyncOnly, 2, 0))).toEqual({ line: 7 });
  });

  it("a throw in the init script has no line; its frames name the init line", () => {
    // The init's 2 lines follow 2 wrapper lines, and the sentinel takes one: offset 5.
    const raw = `Error: i\n${userFrame("helper", 4)}\n${userFrame("Object.eval", 7)}\n${PLUMBING}`;
    expect(tidy(cleanStack(raw, 5, 2))).toEqual({
      initLine: 2,
      stack: "    at helper (init script line 2)\n    at <top level> (line 2)",
    });
  });

  it("a throw at the init's own top level: initLine only, no line, no stack", () => {
    const raw = `Error: i\n${userFrame("Object.eval", 3)}\n${PLUMBING}`;
    expect(tidy(cleanStack(raw, 4, 2))).toEqual({ initLine: 1 });
  });

  it("without an init (initBase 0), a frame before the command has no init line", () => {
    const raw = `Error: w\n${userFrame("odd", 2)}\n${userFrame("Object.eval", 3)}`;
    expect(tidy(cleanStack(raw, 2, 0))).toEqual({
      stack: "    at odd\n    at <top level> (line 1)",
    });
  });

  it("a frame on a wrapper line keeps its name without a line", () => {
    const raw = `Error: w\n${userFrame("odd", 1)}\n${userFrame("Object.eval", 3)}`;
    expect(tidy(cleanStack(raw, 2, 0))).toEqual({
      stack: "    at odd\n    at <top level> (line 1)",
    });
  });
});

describe("uxp engine script: thrown stacks (executed for real)", () => {
  it("cleans a nested throw to the user's frames", async () => {
    const { done } = await runEngine(
      "",
      'function a() {\n  b();\n}\nfunction b() {\n  throw new Error("boom");\n}\na();',
    );
    expect(done.error?.response).toEqual({
      name: "Error",
      message: "boom",
      line: 5,
      stack: "    at b (line 5)\n    at a (line 2)\n    at <top level> (line 7)",
    });
  });

  it("names an init-script function's frame by its init line", async () => {
    const { done } = await runEngine("var h = function h() {\n  throw new Error('i');\n};", "h();");
    expect(done.error?.response).toEqual({
      name: "Error",
      message: "i",
      stack: "    at h (init script line 2)\n    at <top level> (line 1)",
    });
  });

  it("sends no stack for a throw at top level", async () => {
    const { done } = await runEngine("", "null.x;");
    expect(done.error?.response).toMatchObject({ name: "TypeError", line: 1 });
    expect(done.error?.response).not.toHaveProperty("stack");
  });

  it("does not call a stack getter the user put on the Error", async () => {
    const code =
      'const e = new Error("g");\n' +
      'Object.defineProperty(e, "stack", { get() { throw new Error("getter"); } });\n' +
      "throw e;";
    const { done } = await runEngine("", code);
    expect(done.error?.response).toEqual({ name: "Error", message: "g" });
  });

  it("cleans a string the user assigned as the stack to nothing", async () => {
    const { done } = await runEngine(
      "",
      'const e = new Error("s");\ne.stack = "made up";\nthrow e;',
    );
    expect(done.error?.response).toEqual({ name: "Error", message: "s" });
  });

  it("does not read the stack once the user replaced Error.prepareStackTrace", async () => {
    const saved = Object.getOwnPropertyDescriptor(Error, "prepareStackTrace");
    try {
      const code =
        'Error.prepareStackTrace = () => { throw new Error("pst"); };\n' +
        'function f() { throw new Error("after"); }\nf();';
      const { done } = await runEngine("", code);
      expect(done.error?.response).toEqual({ name: "Error", message: "after" });
    } finally {
      if (saved) Object.defineProperty(Error, "prepareStackTrace", saved);
      else delete (Error as { prepareStackTrace?: unknown }).prepareStackTrace;
    }
  });
});

// UXPSCRIPT ignores doScript's undo arguments, so the engine runs the command inside a second
// app.doScript, which groups what its function does synchronously. The fake sets `inGroup` only
// while that function runs.
describe("uxp engine script: undo per command", () => {
  type Call = { language: string; args: unknown[]; mode: string; name?: string };
  const G = globalThis as { __undoProbe?: { inGroup: boolean; runs: number } };
  const grouping = (calls: Call[], fail?: "before" | "after"): FakeDoScript => {
    return (script, language, args, mode, name) => {
      calls.push({ language: String(language), args, mode: String(mode), name });
      if (fail === "before") throw new Error("refused");
      G.__undoProbe!.inGroup = true;
      try {
        if (typeof script === "function") script();
      } finally {
        G.__undoProbe!.inGroup = false;
      }
      if (fail === "after") throw new Error("group close failed");
      return undefined;
    };
  };
  const PROBE = "const p = globalThis.__undoProbe; p.runs++;";

  it("toggle on: the command starts inside one named ENTIRE_SCRIPT group", async () => {
    G.__undoProbe = { inGroup: false, runs: 0 };
    const calls: Call[] = [];
    const { done } = await runEngine("", `${PROBE} return p.inGroup;`, {
      undoName: "tf.add()",
      doScript: grouping(calls),
    });
    expect(done).toEqual({ ok: true, result: { dataType: "BOOLEAN", response: true } });
    expect(calls).toEqual([
      { language: "UXPSCRIPT", args: [], mode: "ENTIRE_SCRIPT", name: "tf.add()" },
    ]);
    expect(G.__undoProbe.runs).toBe(1);
  });

  it("toggle on: what runs after an await is outside the group", async () => {
    G.__undoProbe = { inGroup: false, runs: 0 };
    const { done } = await runEngine(
      "",
      `${PROBE} const before = p.inGroup; await null; return [before, p.inGroup];`,
      { undoName: "x", doScript: grouping([]) },
    );
    expect(done.result).toEqual({
      dataType: "ARRAY",
      response: [
        { dataType: "BOOLEAN", response: true },
        { dataType: "BOOLEAN", response: false },
      ],
    });
  });

  it("the init script runs inside the group too", async () => {
    G.__undoProbe = { inGroup: false, runs: 0 };
    const { done } = await runEngine("var seen = globalThis.__undoProbe.inGroup;", "seen", {
      undoName: "x",
      doScript: grouping([]),
    });
    expect(done.result).toEqual({ dataType: "BOOLEAN", response: true });
  });

  it.for([
    ["toggle off (empty name)", ""],
    ["no args[4] (the four-argument call)", undefined],
    ["a non-string args[4]", true],
  ] as const)("%s: no group, the command runs once", async ([, undoName]) => {
    G.__undoProbe = { inGroup: false, runs: 0 };
    const calls: Call[] = [];
    const { done } = await runEngine("", `${PROBE} return p.inGroup;`, {
      undoName,
      doScript: grouping(calls),
    });
    expect(done).toEqual({ ok: true, result: { dataType: "BOOLEAN", response: false } });
    expect(calls).toEqual([]);
    expect(G.__undoProbe.runs).toBe(1);
  });

  it("doScript refusing before it calls the function: the command runs once, ungrouped", async () => {
    G.__undoProbe = { inGroup: false, runs: 0 };
    const { done } = await runEngine("", `${PROBE} return p.inGroup;`, {
      undoName: "x",
      doScript: grouping([], "before"),
    });
    expect(done).toEqual({ ok: true, result: { dataType: "BOOLEAN", response: false } });
    expect(G.__undoProbe.runs).toBe(1);
  });

  it("doScript throwing after the function ran: the command is not run again", async () => {
    G.__undoProbe = { inGroup: false, runs: 0 };
    const { done } = await runEngine("", `${PROBE} return p.runs;`, {
      undoName: "x",
      doScript: grouping([], "after"),
    });
    expect(done).toEqual({ ok: true, result: { dataType: "NUMBER", response: 1 } });
    expect(G.__undoProbe.runs).toBe(1);
  });

  it("a command that throws inside the group: one error done line", async () => {
    G.__undoProbe = { inGroup: false, runs: 0 };
    const { done } = await runEngine("", `${PROBE} throw new TypeError("mid");`, {
      undoName: "x",
      doScript: grouping([]),
    });
    expect(done.ok).toBe(false);
    expect(done.error?.response).toMatchObject({ name: "TypeError", message: "mid", line: 1 });
  });

  it("a command that does not compile: no group, a SyntaxError done line", async () => {
    const calls: Call[] = [];
    const { done } = await runEngine("", "return (", { undoName: "x", doScript: grouping(calls) });
    expect(done.ok).toBe(false);
    expect(done.error?.response).toMatchObject({ name: "SyntaxError" });
    expect(calls).toEqual([]);
  });
});

// The init and the command compile as one body, with __cc3InitDone() between them: a throw before
// that call is the init's. A broken init only warns, and the command then runs alone.
describe("uxp engine script: the init in the command's scope", () => {
  const R = { tags: ["regression"] };
  const warnings = (logs: ExecuteLogEntry[]) =>
    logs.filter((l) => l.level === "warn").map((l) => l.parts[0].response);

  it.for([
    ["const", "const fromInit = 40;"],
    ["let", "let fromInit = 40;"],
    ["function", "function f() { return 40; }\nconst fromInit = f();"],
    ["class", "class K { static v() { return 40; } }\nconst fromInit = K.v();"],
  ] as const)("an init %s is visible to the command", R, async ([, init]) => {
    const { logs, done } = await runEngine(init, "fromInit + 2");
    expect(done).toEqual({ ok: true, result: { dataType: "NUMBER", response: 42 } });
    expect(logs).toEqual([]);
  });

  it("a function the init declares is callable from the command", async () => {
    const { done } = await runEngine("function twice(n) { return n * 2; }", "twice(21)");
    expect(done.result).toEqual({ dataType: "NUMBER", response: 42 });
  });

  it("an async command after an init, and an init that awaits", async () => {
    const a = await runEngine("const base = 40;", "await Promise.resolve(base + 2)");
    expect(a.done.result).toEqual({ dataType: "NUMBER", response: 42 });
    const b = await runEngine("const base = await Promise.resolve(40);", "base + 2");
    expect(b.done.result).toEqual({ dataType: "NUMBER", response: 42 });
  });

  it("an init that does not compile: one warning, and the command runs", async () => {
    const { logs, done } = await runEngine("const = ;", "1 + 1");
    expect(done).toEqual({ ok: true, result: { dataType: "NUMBER", response: 2 } });
    expect(warnings(logs)).toEqual([expect.stringMatching(/^Init script failed: SyntaxError: /)]);
  });

  it("an init that throws midway: its line in the warning, the command runs alone", async () => {
    const init = 'const a = 1;\n$M.seen = "yes";\nthrow new Error("mid");';
    const { logs, done } = await runEngine(init, 'typeof a + " " + $M.seen');
    expect(done.result).toEqual({ dataType: "STRING", response: "undefined yes" });
    expect(warnings(logs)).toEqual(["Init script failed: Error: mid (init script line 3)"]);
  });

  it("an init that throws inside its own function: the warning has the throw's line", async () => {
    const init = "function bad() {\n  throw new TypeError('t');\n}\nbad();";
    const { logs } = await runEngine(init, "1");
    expect(warnings(logs)).toEqual(["Init script failed: TypeError: t (init script line 2)"]);
  });

  it("an init that throws after an await: still the init's", async () => {
    const { logs, done } = await runEngine("await null;\nthrow new Error('late');", "7");
    expect(done.result).toEqual({ dataType: "NUMBER", response: 7 });
    expect(warnings(logs)).toEqual(["Init script failed: Error: late (init script line 2)"]);
  });

  it.for([
    ["null", "throw null;", "Init script failed: Error: null"],
    ["a string", 'throw "s";', "Init script failed: Error: s"],
    [
      "an object whose getters throw",
      "throw { get name() { throw 1; }, get message() { throw 2; } };",
      "Init script failed: Error: [object Object]",
    ],
  ] as const)("an init that throws %s: a warning, never a lost done line", async ([, init, w]) => {
    const { logs, done } = await runEngine(init, "3");
    expect(done.result).toEqual({ dataType: "NUMBER", response: 3 });
    expect(warnings(logs)).toEqual([w]);
  });

  it("init and command declaring the same name: a warning naming why, the command runs", async () => {
    const { logs, done } = await runEngine("const x = 1;", "const x = 2;\nreturn x;");
    expect(done.result).toEqual({ dataType: "NUMBER", response: 2 });
    expect(warnings(logs)).toEqual([
      expect.stringMatching(
        /^Init script not run, it does not compile together with the command: SyntaxError: .*'x'/,
      ),
    ]);
  });

  it("a command that throws: its own line and stack, no init blame", async () => {
    const init = "const a = 1;\nconst b = 2;";
    const code = 'function f() {\n  throw new Error("cmd");\n}\nf();';
    const { logs, done } = await runEngine(init, code);
    expect(done.error?.response).toEqual({
      name: "Error",
      message: "cmd",
      line: 2,
      stack: "    at f (line 2)\n    at <top level> (line 4)",
    });
    expect(logs).toEqual([]);
  });

  it("a command that throws calling an init function: the init's line in its stack", async () => {
    const init = "const a = 1;\nfunction h() {\n  throw new Error('in h');\n}";
    const { logs, done } = await runEngine(init, "\nh();");
    expect(done.error?.response).toEqual({
      name: "Error",
      message: "in h",
      stack: "    at h (init script line 3)\n    at <top level> (line 2)",
    });
    expect(logs).toEqual([]);
  });

  it("an init with CRLF line ends: the command's line is still right", async () => {
    const { done } = await runEngine("const a = 1;\r\nconst b = 2;\r\n", "a;\nnull.x;");
    expect(done.error?.response).toMatchObject({ name: "TypeError", line: 2 });
  });

  it("a command that does not compile after a good init: its SyntaxError, no warning", async () => {
    const { logs, done } = await runEngine("const a = 1;", "const ((");
    expect(done.ok).toBe(false);
    expect(done.error?.response).toMatchObject({ name: "SyntaxError" });
    expect(logs).toEqual([]);
  });

  it("init and command both broken: the init's warning, then the command's SyntaxError", async () => {
    const { logs, done } = await runEngine("const = ;", "const ((");
    expect(warnings(logs)).toEqual([expect.stringMatching(/^Init script failed: SyntaxError: /)]);
    expect(done.error?.response).toMatchObject({ name: "SyntaxError" });
  });

  // They compile only together: the init opens a block that the command closes.
  it("an init that throws when the command alone does not compile: its SyntaxError", async () => {
    const { logs, done } = await runEngine("throw new Error('i');\n{", "}");
    expect(warnings(logs)).toEqual(["Init script failed: Error: i (init script line 1)"]);
    expect(done.ok).toBe(false);
    expect(done.error?.response).toMatchObject({ name: "SyntaxError" });
  });

  it("an empty init: the command alone, lines as before", async () => {
    const { logs, done } = await runEngine("", "const a = 1;\nnull.x;");
    expect(done.error?.response).toMatchObject({ name: "TypeError", line: 2 });
    expect(logs).toEqual([]);
  });

  describe("undo per command", () => {
    const G = globalThis as { __o06?: { groups: number; inGroup: boolean; runs: number } };
    const fake: FakeDoScript = (script) => {
      G.__o06!.groups++;
      G.__o06!.inGroup = true;
      try {
        if (typeof script === "function") script();
      } finally {
        G.__o06!.inGroup = false;
      }
      return undefined;
    };

    it("init and command start inside one group, the command runs once", async () => {
      G.__o06 = { groups: 0, inGroup: false, runs: 0 };
      const init = "const p = globalThis.__o06;\nconst initIn = p.inGroup;";
      const { done } = await runEngine(init, "p.runs++;\nreturn [initIn, p.inGroup];", {
        undoName: "u",
        doScript: fake,
      });
      expect(done.result).toEqual({
        dataType: "ARRAY",
        response: [
          { dataType: "BOOLEAN", response: true },
          { dataType: "BOOLEAN", response: true },
        ],
      });
      expect(G.__o06).toMatchObject({ groups: 1, runs: 1 });
    });

    it("an init that throws: the command alone starts in a group of its own, once", async () => {
      G.__o06 = { groups: 0, inGroup: false, runs: 0 };
      const { done } = await runEngine(
        "throw new Error('i');",
        "const p = globalThis.__o06;\np.runs++;\nreturn p.inGroup;",
        { undoName: "u", doScript: fake },
      );
      expect(done.result).toEqual({ dataType: "BOOLEAN", response: true });
      expect(G.__o06).toMatchObject({ groups: 2, runs: 1 });
    });

    it("a command that throws after the init: not run a second time", async () => {
      G.__o06 = { groups: 0, inGroup: false, runs: 0 };
      const { done } = await runEngine(
        "const p = globalThis.__o06;",
        'p.runs++;\nthrow new Error("c");',
        { undoName: "u", doScript: fake },
      );
      expect(done.error?.response).toMatchObject({ message: "c", line: 2 });
      expect(G.__o06).toMatchObject({ groups: 1, runs: 1 });
    });
  });
});

// Each write appends to the bridge and never rewrites it: the host polls the file, so it may only
// grow. A refused write must not lose a line, the done line above all.
describe("uxp engine script: bridge writes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("appends each line with flag 'a', one line a write, never reading the bridge", async () => {
    const { logs, done } = await runEngine("", "console.log(1); console.log(2); return 3;");
    expect(done).toMatchObject({ ok: true, result: { dataType: "NUMBER", response: 3 } });
    expect(logs.map((l) => l.parts[0].response)).toEqual([1, 2]);
    expect(writes).toHaveLength(3);
    for (const w of writes) {
      expect(w.flag).toBe("a");
      expect(w.data.split("\n")).toHaveLength(2);
    }
    expect(reads).toBe(0);
  });

  it("keeps what the file already held: it appends, never overwrites", async () => {
    const before = JSON.stringify({ t: "log", entry: { level: "log", parts: [] } }) + "\n";
    const { logs, done } = await runEngine("", "console.log('x'); 1", { initial: before });
    expect(done.ok).toBe(true);
    expect(logs).toHaveLength(2);
    expect(logs[0].parts).toEqual([]);
  });

  it("creates a missing bridge file", async () => {
    const { done } = await runEngine("", "1", { initial: undefined });
    expect(done).toMatchObject({ ok: true });
  });

  it("writes multi-byte text and newlines inside a log as one JSON line", async () => {
    const text = "a" + String.fromCodePoint(0x4e2d, 0x1f600, 0x65, 0x301) + "\nb";
    const { logs } = await runEngine("", `console.log(${JSON.stringify(text)}); 1`);
    expect(logs[0].parts[0]).toEqual({ dataType: "STRING", response: text });
    expect(writes[0].data.split("\n")).toHaveLength(2);
  });

  it("a refused log write fails nothing: the line goes out, in order, with the next", async () => {
    const { logs, done } = await runEngine(
      "",
      "console.log('a'); console.log('b'); console.log('c'); return 'ok';",
      { refuse: (n) => n === 1 },
    );
    expect(done).toMatchObject({ ok: true, result: { dataType: "STRING", response: "ok" } });
    expect(logs.map((l) => l.parts[0].response)).toEqual(["a", "b", "c"]);
    expect(writes[1].refused).toBe(true);
    expect(writes[2].data.split("\n")).toHaveLength(3);
  });

  it("a refused done line is retried until it goes out, after the waiting logs", async () => {
    vi.useFakeTimers();
    // The writes: the log, the log with the done line, a retry, then the one that succeeds.
    const run = runEngine("", "console.log('a'); return 7;", { refuse: (n) => n <= 2 });
    await vi.runAllTimersAsync();
    const { logs, done } = await run;
    expect(done).toMatchObject({ ok: true, result: { dataType: "NUMBER", response: 7 } });
    expect(logs.map((l) => l.parts[0].response)).toEqual(["a"]);
    expect(writes).toHaveLength(4);
  });

  it("retries the done line of a compile error and of a thrown command too", async () => {
    vi.useFakeTimers();
    const compile = runEngine("", "return (;", { refuse: (n) => n === 0 });
    await vi.runAllTimersAsync();
    expect((await compile).done).toMatchObject({ ok: false, error: { dataType: "ERROR" } });
    const thrown = runEngine("", "throw new Error('boom')", { refuse: (n) => n === 0 });
    await vi.runAllTimersAsync();
    expect((await thrown).done).toMatchObject({
      ok: false,
      error: { response: { message: "boom" } },
    });
  });

  it("gives up after 100 retries without throwing out: a file that never frees", async () => {
    vi.useFakeTimers();
    const run = runEngine("", "console.log('a'); 1", { refuse: () => true, allowNoDone: true });
    await vi.runAllTimersAsync();
    const { done } = await run; // resolved: nothing escaped
    expect(done).toBeNull();
    expect(writes).toHaveLength(1 + 1 + 100); // the log, the done, 100 retries
    expect(writes.every((w) => w.refused)).toBe(true);
  });
});

// doScript damages an emoji, a lone surrogate and a NUL in an argument, so strings travel encoded
// (CC3-F35).
describe("uxp engine script: encoded arguments", () => {
  const cp = String.fromCodePoint;
  const E = cp(0x1f600);
  const R = { tags: ["regression"] };
  const units = (s: string) => Array.from(s, (c) => c.codePointAt(0));

  it("an emoji in a string literal: the value round-trips", R, async () => {
    const { done } = await runEngine("", `"a${E}b"`);
    expect(done.ok).toBe(true);
    expect(units(done.result?.response as string)).toEqual(units(`a${E}b`));
  });

  it.for([
    ["a comment", `1 + 1 // ${E}`, 2],
    ["the code's first line", `// ${E}\nreturn 2;`, 2],
    ["a % literal", `"%E0".length + 5 % 3`, 5],
    ["many emoji", `${JSON.stringify(E.repeat(2000))}.length`, 4000],
  ] as const)("an emoji or a %% in %s runs", R, async ([, code, n]) => {
    expect((await runEngine("", code)).done).toEqual({
      ok: true,
      result: { dataType: "NUMBER", response: n },
    });
  });

  it("an emoji in the init script and in a log", R, async () => {
    const { done, logs } = await runEngine(
      `var e = "${E}";`,
      `console.log(e + "${E}"); return e.length;`,
    );
    expect(done.result).toEqual({ dataType: "NUMBER", response: 2 });
    expect(logs[0].parts[0]).toEqual({ dataType: "STRING", response: E + E });
  });

  it("a lone surrogate and a NUL reach the command exactly", R, async () => {
    // The source holds the characters themselves, not escapes.
    const s = `x${cp(0xd83d)}y${cp(0)}z${cp(0xde00)}`;
    const { done } = await runEngine("", `"${s}".split("").map((c) => c.charCodeAt(0))`);
    expect(done.result).toEqual({
      dataType: "ARRAY",
      response: [0x78, 0xd83d, 0x79, 0, 0x7a, 0xde00].map((n) => ({
        dataType: "NUMBER",
        response: n,
      })),
    });
    const raw = await runEngine("", `"x${cp(0xd83d)}y"`);
    expect(raw.done.result).toEqual({ dataType: "STRING", response: `x${cp(0xd83d)}y` });
  });

  it("the undo name reaches the group decoded", R, async () => {
    const names: (string | undefined)[] = [];
    const doScript: FakeDoScript = (script, _l, _a, _m, name) => {
      names.push(name);
      return typeof script === "function" ? script() : undefined;
    };
    const { done } = await runEngine("", "1", { undoName: `tf ${E} 100%`, doScript });
    expect(done.ok).toBe(true);
    expect(names).toEqual([`tf ${E} 100%`]);
  });

  it("the bridge path is decoded before the engine writes to it", async () => {
    await runEngine("", "1", { rawArgs: [encodeArg("C:/t%mp/b.txt"), "", "1", false, ""] });
    expect(writes.map((w) => w.path)).toEqual(["C:/t%mp/b.txt"]);
  });

  it.for([
    ["the code", ["C:/bridge.txt", "", "5 % 3", false, ""]],
    ["the init script", ["C:/bridge.txt", "%zz", "1", false, ""]],
    ["the undo name", ["C:/bridge.txt", "", "1", false, "100%"]],
  ] as const)(
    "%s not encoded, with a stray %%: one error done line, nothing runs",
    async ([, raw]) => {
      const calls: unknown[] = [];
      const { done, logs } = await runEngine("", "", {
        rawArgs: [...raw],
        doScript: (...a) => calls.push(a),
      });
      expect(done).toEqual({
        ok: false,
        error: { dataType: "ERROR", response: { name: "Error", message: ARG_DAMAGED } },
      });
      expect(logs).toEqual([]);
      expect(calls).toEqual([]);
      expect(writes.filter((w) => w.data.includes('"t":"done"'))).toHaveLength(1);
    },
  );

  // The host reads no file at such a path, so the command must not run. The host then waits until
  // Stop waiting, as for any run with no done line.
  it.for([
    ["will not decode", "C:/100%/b.txt"],
    ["is empty", ""],
    ["is relative (UXP's text for a number or null)", "5"],
    ["is relative, a name", "bridge.txt"],
  ] as const)(
    "a bridge path that %s: nothing written, the command does not run",
    async ([, path]) => {
      const calls: unknown[] = [];
      const { done } = await runEngine("", "", {
        rawArgs: [path, "", "1", false, ""],
        doScript: (...a) => calls.push(a),
        allowNoDone: true,
      });
      expect(done).toBeNull();
      expect(writes).toEqual([]);
      expect(calls).toEqual([]);
    },
  );

  it("an unencoded argument with no % runs as itself", async () => {
    const { done } = await runEngine("", "", {
      rawArgs: ["C:/bridge.txt", "", "1 + 1", false, ""],
    });
    expect(done).toEqual({ ok: true, result: { dataType: "NUMBER", response: 2 } });
  });
});

// Without handling of their own, these built-ins would serialize as {} or as text.
describe("uxp engine script: more value types", () => {
  const result = async (code: string, depthArgs?: unknown[]) => {
    const { done } = await runEngine("", code, { depthArgs });
    expect(done.ok).toBe(true);
    return done.result;
  };
  const N = (response: number) => ({ dataType: "NUMBER", response });
  const S = (response: string) => ({ dataType: "STRING", response });
  const NTD = { dataType: "NTD", response: "NESTING TOO DEEP" };

  it.for([
    ["NaN", "NaN"],
    ["1/0", "Infinity"],
    ["-1/0", "-Infinity"],
  ])("%s is a NUMBER by name, not null", async ([code, name]) => {
    expect(await result(`return ${code};`)).toEqual({ dataType: "NUMBER", response: name });
  });

  it("a finite number stays a number", async () => {
    expect(await result("return -2.5;")).toEqual(N(-2.5));
  });

  it("a BigInt is its digits", async () => {
    expect(await result("return 12n ** 20n;")).toEqual({
      dataType: "BIGINT",
      response: "3833759992447475122176",
    });
  });

  it("a Symbol is its string form", async () => {
    expect(await result("return [Symbol('s'), Symbol()];")).toEqual({
      dataType: "ARRAY",
      response: [
        { dataType: "SYMBOL", response: "Symbol(s)" },
        { dataType: "SYMBOL", response: "Symbol()" },
      ],
    });
  });

  it("a Map is a MAP of its entries, object keys included", async () => {
    expect(await result("return new Map([['a', 1], [{ k: 2 }, [true]]]);")).toEqual({
      dataType: "MAP",
      response: [
        [S("a"), N(1)],
        [
          { dataType: "OBJECT", response: { k: N(2) } },
          { dataType: "ARRAY", response: [{ dataType: "BOOLEAN", response: true }] },
        ],
      ],
    });
  });

  it("a Set is a SET of its values", async () => {
    expect(await result("return new Set([1, 'a', 1]);")).toEqual({
      dataType: "SET",
      response: [N(1), S("a")],
    });
  });

  it("a Map subclass is a MAP too", async () => {
    expect(await result("class M extends Map {} return new M([[1, 2]]);")).toEqual({
      dataType: "MAP",
      response: [[N(1), N(2)]],
    });
  });

  it("a Map and a Set count against the depth guard", async () => {
    expect(await result("return new Map([[1, new Set([[1]])]]);", [2])).toEqual({
      dataType: "MAP",
      response: [[N(1), { dataType: "SET", response: [NTD] }]],
    });
  });

  it("an object built on Map.prototype is not a MAP (negative)", async () => {
    expect(await result("const o = Object.create(Map.prototype); o.a = 1; return o;")).toEqual({
      dataType: "OBJECT",
      className: "Map",
      // Map.prototype's size getter throws on it, so that field holds the error.
      response: {
        a: N(1),
        size: { dataType: "UKN", response: expect.stringMatching(/^TypeError: /) },
      },
    });
  });

  it("replacing Map, Set and their methods changes nothing", async () => {
    const code =
      "const m = new Map([[1, 2]]); const s = new Set([3]);" +
      "Map.prototype.forEach = () => { throw new Error('x'); };" +
      "Set.prototype.forEach = () => { throw new Error('x'); };" +
      "globalThis.Map = class {}; globalThis.Set = class {};" +
      "return [m, s];";
    // The command replaces globals of the shared test realm; UXP gives each command a fresh one.
    const saved = [Map, Set] as const;
    const forEach = [Map.prototype, Set.prototype].map((p) =>
      Object.getOwnPropertyDescriptor(p, "forEach"),
    );
    let got: Envelope | undefined;
    try {
      got = await result(code);
    } finally {
      [globalThis.Map, globalThis.Set] = [saved[0], saved[1]];
      [Map.prototype, Set.prototype].forEach((p, i) =>
        Object.defineProperty(p, "forEach", forEach[i]!),
      );
    }
    expect(got).toEqual({
      dataType: "ARRAY",
      response: [
        { dataType: "MAP", response: [[N(1), N(2)]] },
        { dataType: "SET", response: [N(3)] },
      ],
    });
  });

  it("a Promise inside a result is a PROMISE", async () => {
    expect(await result("return [Promise.resolve(1)];")).toEqual({
      dataType: "ARRAY",
      response: [{ dataType: "PROMISE", response: "Promise" }],
    });
  });

  it("a thenable that is not a Promise is not a PROMISE (negative)", async () => {
    expect(await result("return [{ then: 1 }];")).toEqual({
      dataType: "ARRAY",
      // eslint-disable-next-line unicorn/no-thenable -- a thenable is the point of the test
      response: [{ dataType: "OBJECT", response: { then: N(1) } }],
    });
  });
});

// Whatever a value does while it is read, nothing escapes the serializer.
describe("uxp engine script: a value that fights being read", () => {
  const result = async (code: string) => {
    const { done } = await runEngine("", code);
    expect(done.ok).toBe(true);
    return done.result;
  };

  // Returned by itself, the Proxy would throw at the command's own await, before the serializer.
  it("a revoked Proxy inside a result is that value's error", async () => {
    const code = "const p = Proxy.revocable({}, {}); p.revoke(); return [p.proxy, 1];";
    expect(await result(code)).toEqual({
      dataType: "ARRAY",
      response: [
        { dataType: "UKN", response: expect.stringMatching(/^TypeError: /) },
        { dataType: "NUMBER", response: 1 },
      ],
    });
  });

  it("an array whose map was replaced is still read item by item", async () => {
    expect(
      await result("const a = [1, 2]; a.map = () => { throw new Error('x'); }; return a;"),
    ).toEqual({
      dataType: "ARRAY",
      response: [
        { dataType: "NUMBER", response: 1 },
        { dataType: "NUMBER", response: 2 },
      ],
    });
  });

  it("an Error whose name and message are throwing getters is still an ERROR", async () => {
    const code =
      "const e = new Error('m'); Object.defineProperty(e, 'name', { get() { throw 1; } });" +
      "Object.defineProperty(e, 'message', { get() { throw 1; } }); return e;";
    expect(await result(code)).toEqual({
      dataType: "ERROR",
      response: { name: "Error", message: "" },
    });
  });

  it("a function whose name is a throwing getter has no name", async () => {
    const code =
      "const f = function g() {}; Object.defineProperty(f, 'name', { get() { throw 1; } }); return f;";
    expect(await result(code)).toEqual({ dataType: "FUNCTION", response: { name: "" } });
  });

  it("a Date whose toLocaleString throws is its plain text", async () => {
    const code =
      "const d = new Date(0); d.toLocaleString = () => { throw 1; }; d.toString = () => 'epoch'; return d;";
    expect(await result(code)).toEqual({ dataType: "DATE", response: "epoch" });
  });

  it("a class instance with fields carries its class; a plain object does not (negative)", async () => {
    expect(
      await result("class Foo { constructor() { this.a = 1; } } return [new Foo(), { a: 1 }];"),
    ).toEqual({
      dataType: "ARRAY",
      response: [
        {
          dataType: "OBJECT",
          className: "Foo",
          response: { a: { dataType: "NUMBER", response: 1 } },
        },
        { dataType: "OBJECT", response: { a: { dataType: "NUMBER", response: 1 } } },
      ],
    });
  });

  it("an instance whose toString throws is still an INSTANCE", async () => {
    expect(await result("class Bad { toString() { throw 1; } } return new Bad();")).toEqual({
      dataType: "INSTANCE",
      response: { className: "Bad" },
    });
  });
});

// An instance shows its own fields, then the getters on its prototype chain.
describe("uxp engine script: an instance's prototype getters", () => {
  const result = async (code: string) => {
    const { done } = await runEngine("", code);
    expect(done.ok).toBe(true);
    return done.result;
  };
  const N = (n: number) => ({ dataType: "NUMBER", response: n });

  it("a throwing getter is that field's error, never the result's (negative)", async () => {
    const code =
      "class A { get ok() { return 1; } get bad() { throw new RangeError('no'); }" +
      " get odd() { throw Object.create(null); } } return new A();";
    expect(await result(code)).toEqual({
      dataType: "OBJECT",
      className: "A",
      response: {
        ok: N(1),
        bad: { dataType: "UKN", response: "RangeError: no" },
        odd: { dataType: "UKN", response: "Error: [object Object]" },
      },
    });
  });

  it("own fields come first, then getters nearest prototype first", async () => {
    const code =
      "class B { get b() { return 2; } } class C extends B { constructor() { super(); this.a = 1; }" +
      " get c() { return 3; } } return new C();";
    const r = await result(code);
    expect(Object.keys(r?.response as object)).toEqual(["a", "c", "b"]);
  });

  it("an own field hides a getter of that name, and a nearer getter a further one (negative)", async () => {
    const code =
      "class B { get x() { throw new Error('read'); } get y() { throw new Error('read'); } }" +
      "class C extends B { get x() { return 'near'; } }" +
      "const c = new C(); Object.defineProperty(c, 'y', { value: 'own', enumerable: true }); return c;";
    expect(await result(code)).toEqual({
      dataType: "OBJECT",
      className: "C",
      response: {
        y: { dataType: "STRING", response: "own" },
        x: { dataType: "STRING", response: "near" },
      },
    });
  });

  it("an own non-enumerable field hides a getter of that name, and is not shown (negative)", async () => {
    const code =
      "class B { get h() { throw new Error('read'); } get v() { return 1; } }" +
      "const b = new B(); Object.defineProperty(b, 'h', { value: 0 }); return b;";
    expect(await result(code)).toEqual({
      dataType: "OBJECT",
      className: "B",
      response: { v: N(1) },
    });
  });

  it("skips constructor, methods, setter-only accessors and Object.prototype (negative)", async () => {
    const code =
      "class D { m() {} set w(v) {} static s() {} get g() { return 1; } } return new D();";
    expect(await result(code)).toEqual({
      dataType: "OBJECT",
      className: "D",
      response: { g: N(1) },
    });
  });

  it("calls each getter with the instance as this", async () => {
    const code =
      "class E { constructor() { this._v = 5; } get v() { return this._v * 2; } } return new E();";
    expect(await result(code)).toEqual({
      dataType: "OBJECT",
      className: "E",
      response: { _v: N(5), v: N(10) },
    });
  });

  it("a getter that yields a new instance each time stops at the depth guard", async () => {
    const { done } = await runEngine(
      "",
      "class L { get next() { return new L(); } } return new L();",
      {
        depthArgs: [2],
      },
    );
    expect(done.result).toEqual({
      dataType: "OBJECT",
      className: "L",
      response: {
        next: {
          dataType: "OBJECT",
          className: "L",
          response: { next: { dataType: "NTD", response: "NESTING TOO DEEP" } },
        },
      },
    });
  });

  it("an object made from a plain object shows that object's getters", async () => {
    const code = "const base = { get k() { return 1; } }; return Object.create(base);";
    expect(await result(code)).toEqual({ dataType: "OBJECT", response: { k: N(1) } });
  });

  it("a plain object's own getter is read once, as before", async () => {
    const code = "let n = 0; const o = { get k() { return ++n; } }; return [o, () => n];";
    const r = await result(code);
    expect((r?.response as unknown[])[0]).toEqual({ dataType: "OBJECT", response: { k: N(1) } });
  });
});

// With args[7] "sync" the command runs as a plain function, so a returned Promise is shown as one
// and raises the "did you mean to await it?" toast. With anything else the body is async and awaits
// the Promise.
describe("uxp engine script: synchronous unless it awaits", () => {
  const SYNC = { awaits: ["sync", "sync"] };
  const PROMISE = { dataType: "PROMISE", response: "Promise" };
  const TOAST = ["uxp-returned-promise"];
  type Done = RunOutput["done"] & { toasts?: unknown };
  const run = async (init: string, code: string, opts: EngineOptions) =>
    (await runEngine(init, code, opts)) as { logs: ExecuteLogEntry[]; done: Done };

  it("a synchronous command's returned Promise is a PROMISE, and raises the toast", async () => {
    const { done } = await run("", "Promise.resolve(1)", SYNC);
    expect(done).toEqual({ ok: true, result: PROMISE, toasts: TOAST });
  });

  // InDesign 22.0 crashes on a Promise rejected with an Error whose stack has a throwing toString,
  // even a caught one. A synchronous throw must therefore reach the done line without a
  // rejected Promise. A V8 hook records every rejection.
  const rejections = async (fn: () => Promise<unknown>) => {
    const settled: Promise<unknown>[] = [];
    const hook = promiseHooks.createHook({ settled: (p) => settled.push(p) });
    try {
      await fn();
    } finally {
      hook();
    }
    const reasons: unknown[] = [];
    await Promise.all(settled.map((p) => p.then(undefined, (r: unknown) => reasons.push(r))));
    return reasons.filter((r) => r instanceof Error && r.message === "cc3-f115");
  };
  const THROW = 'const e = new Error("cc3-f115");\nthrow e;';

  it.for([
    ["the command's", "", THROW],
    ["the init's, with the command alone after it", THROW, "1"],
  ])("%s synchronous throw rejects no Promise on its way out", async ([, init, code]) => {
    let done: Done | undefined;
    expect(await rejections(async () => ({ done } = await run(init, code, SYNC)))).toEqual([]);
    expect(done?.ok).toBe(init === "" ? false : true);
  });

  it("the hook does see a rejection: an awaiting command's own throw is one (negative)", async () => {
    const got = await rejections(() => run("", `await 0;\n${THROW}`, {}));
    expect(got.length).toBeGreaterThan(0);
  });

  it("an async function's call, not awaited, is a PROMISE too", async () => {
    const { done } = await run("", "const f = async () => 1;\nreturn f();", SYNC);
    expect(done).toEqual({ ok: true, result: PROMISE, toasts: TOAST });
  });

  it.for([
    ["no args[7] (the async body)", undefined],
    ['args[7] "async"', ["async", "sync"]],
    ["args[7] false, not the string", [false, "sync"]],
    ['args[7] "SYNC", not exactly "sync"', ["SYNC", "sync"]],
  ] as const)("%s: a returned Promise is awaited, no toast (negative)", async ([, awaits]) => {
    const { done } = await run("", "Promise.resolve(1)", awaits ? { awaits: [...awaits] } : {});
    expect(done).toEqual({ ok: true, result: { dataType: "NUMBER", response: 1 } });
  });

  it("a Promise inside the result raises the toast, in either body", async () => {
    for (const opts of [SYNC, {}]) {
      const { done } = await run("", "[1, Promise.resolve(2)]", opts);
      expect(done.toasts).toEqual(TOAST);
      expect(done.result).toEqual({
        dataType: "ARRAY",
        response: [{ dataType: "NUMBER", response: 1 }, PROMISE],
      });
    }
  });

  it("a result with no Promise raises no toast (negative)", async () => {
    const { done } = await run("", "({ a: [1, 'two'] })", SYNC);
    expect(done).not.toHaveProperty("toasts");
    expect(done.ok).toBe(true);
  });

  it("a Promise only logged raises no toast (negative)", async () => {
    const { logs, done } = await run("", "console.log(Promise.resolve(1)); return 5;", SYNC);
    expect(logs[0].parts).toEqual([PROMISE]);
    expect(done).toEqual({ ok: true, result: { dataType: "NUMBER", response: 5 } });
  });

  it("a Promise past the depth guard is not seen, and raises no toast", async () => {
    const { done } = await run("", "[[[[[Promise.resolve(1)]]]]]", SYNC);
    expect(done).not.toHaveProperty("toasts");
  });

  it("a returned Promise that rejects is still a PROMISE, not the command's error", async () => {
    const { done } = await run("", "Promise.reject(new Error('later'))", SYNC);
    expect(done).toEqual({ ok: true, result: PROMISE, toasts: TOAST });
  });

  it("a synchronous throw is an error done line at the user's line", async () => {
    const { done } = await run("", "const a = 1;\nthrow new RangeError('sync');", SYNC);
    expect(done.ok).toBe(false);
    expect(done.error?.response).toMatchObject({ name: "RangeError", message: "sync", line: 2 });
  });

  it("a synchronous command's syntax error is a SyntaxError done line", async () => {
    const { done } = await run("", "const ((", SYNC);
    expect(done.ok).toBe(false);
    expect(done.error?.response).toMatchObject({ name: "SyntaxError" });
  });

  it("a false args[7] on a command that awaits: a SyntaxError done line, never a throw", async () => {
    const { done } = await run("", "await Promise.resolve(1)", SYNC);
    expect(done.ok).toBe(false);
    expect(done.error?.response).toMatchObject({ name: "SyntaxError" });
  });

  it("statements and an explicit return run synchronously", async () => {
    const { done } = await run("", "const x = 20;\nreturn x * 2;", SYNC);
    expect(done).toEqual({ ok: true, result: { dataType: "NUMBER", response: 40 } });
  });

  describe("with an init script", () => {
    it("both synchronous: one body, one scope", async () => {
      const { done } = await run("const base = 40;", "base + 2", SYNC);
      expect(done).toEqual({ ok: true, result: { dataType: "NUMBER", response: 42 } });
    });

    it("an init that awaits makes the body async: a returned Promise is awaited", async () => {
      const { done } = await run(
        "const base = await Promise.resolve(40);",
        "Promise.resolve(base + 2)",
        { awaits: ["sync", "async"] },
      );
      expect(done).toEqual({ ok: true, result: { dataType: "NUMBER", response: 42 } });
    });

    it("an init that throws: the synchronous command alone, its Promise still a PROMISE", async () => {
      const { logs, done } = await run("throw new Error('bad init');", "Promise.resolve(1)", {
        awaits: ["sync", "async"],
      });
      expect(logs[0].level).toBe("warn");
      expect(done).toEqual({ ok: true, result: PROMISE, toasts: TOAST });
    });

    it("an init that clashes with a synchronous command: warns, the command runs alone", async () => {
      const { logs, done } = await run("const x = await 1;", "const x = 2;\nreturn x;", {
        awaits: ["sync", "async"],
      });
      expect(logs[0].level).toBe("warn");
      expect(done).toEqual({ ok: true, result: { dataType: "NUMBER", response: 2 } });
    });
  });

  describe("undo per command", () => {
    type Probe = { inGroup: boolean; runs: number };
    const G = globalThis as { __undoProbe?: Probe };
    const grouping: FakeDoScript = (script) => {
      G.__undoProbe!.inGroup = true;
      try {
        return typeof script === "function" ? script() : undefined;
      } finally {
        G.__undoProbe!.inGroup = false;
      }
    };
    const PROBE = "const p = globalThis.__undoProbe; p.runs++;";
    const opts = { ...SYNC, undoName: "x", doScript: grouping };

    it("the whole synchronous command is inside the group, even past a .then", async () => {
      G.__undoProbe = { inGroup: false, runs: 0 };
      const { done } = await run(
        "",
        `${PROBE} Promise.resolve().then(() => {}); return p.inGroup;`,
        opts,
      );
      expect(done).toEqual({ ok: true, result: { dataType: "BOOLEAN", response: true } });
      expect(G.__undoProbe.runs).toBe(1);
    });

    it.for([
      ["null", "null", { dataType: "NULL", response: "null" }],
      ["undefined", "undefined", { dataType: "UNDEFINED", response: "undefined" }],
    ] as const)("a command returning %s runs once", async ([, value, envelope]) => {
      G.__undoProbe = { inGroup: false, runs: 0 };
      const { done } = await run("", `${PROBE} return ${value};`, opts);
      expect(done).toEqual({ ok: true, result: envelope });
      expect(G.__undoProbe.runs).toBe(1);
    });

    it("a synchronous throw inside the group: nothing throws through doScript, one error done line", async () => {
      G.__undoProbe = { inGroup: false, runs: 0 };
      let thrownThrough = false;
      const watching: FakeDoScript = (...a) => {
        try {
          return grouping(...a);
        } catch (e) {
          thrownThrough = true;
          throw e;
        }
      };
      const { done } = await run("", `${PROBE}\nthrow new TypeError("mid");`, {
        ...opts,
        doScript: watching,
      });
      expect(thrownThrough).toBe(false);
      expect(done.error?.response).toMatchObject({ name: "TypeError", message: "mid", line: 2 });
      expect(G.__undoProbe.runs).toBe(1);
    });
  });
});
