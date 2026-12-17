import { describe, expect, it } from "vite-plus/test";
import type { Envelope } from "../../../types/messages";
import {
  byteSize,
  copyAsJson,
  copyAsText,
  escapedPath,
  extendScriptPath,
  formatSize,
  isIncomplete,
  logAsJson,
  logAsText,
  nativePathOf,
  notSent,
} from "./copy-text";

// Built from the envelope, never from the screen.

const O = { maxDepth: 4 };
const S = (response: string): Envelope => ({ dataType: "STRING", response });
const N = (response: number): Envelope => ({ dataType: "NUMBER", response });
const B = (response: boolean): Envelope => ({ dataType: "BOOLEAN", response });
const U: Envelope = { dataType: "UNDEFINED", response: "undefined" };
const NUL: Envelope = { dataType: "NULL", response: "null" };
const NTD: Envelope = { dataType: "NTD", response: "NESTING TOO DEEP" };
const obj = (response: Record<string, Envelope>, className?: string): Envelope =>
  className === undefined
    ? { dataType: "OBJECT", response }
    : { dataType: "OBJECT", response, className };
const arr = (...response: Envelope[]): Envelope => ({ dataType: "ARRAY", response });
const text = (e: Envelope) => copyAsText(e, O);
const json = (e: Envelope) => JSON.parse(copyAsJson(e, O)) as unknown;

const LEAVES: [string, Envelope, string, unknown][] = [
  ["STRING", S("a b"), '"a b"', "a b"],
  ["NUMBER", N(1.5), "1.5", 1.5],
  ["NaN", { dataType: "NUMBER", response: "NaN" }, "NaN", null],
  ["-Infinity", { dataType: "NUMBER", response: "-Infinity" }, "-Infinity", null],
  ["BOOLEAN", B(false), "false", false],
  ["BIGINT", { dataType: "BIGINT", response: "12" }, "12n", "12n"],
  ["SYMBOL", { dataType: "SYMBOL", response: "Symbol(x)" }, "Symbol(x)", "Symbol(x)"],
  ["REGEXP", { dataType: "REGEXP", response: "/a+/g" }, "/a+/g", "/a+/g"],
  ["NULL", NUL, "null", null],
  [
    "ENUM",
    { dataType: "ENUM", response: "Justification.LEFT_ALIGN" },
    "Justification.LEFT_ALIGN",
    "Justification.LEFT_ALIGN",
  ],
  [
    "NATIVE",
    { dataType: "NATIVE", response: "Rectangle" },
    "[object Rectangle]",
    "[object Rectangle]",
  ],
  [
    "COLLECTION",
    { dataType: "COLLECTION", response: "Pages (3)" },
    "[object Pages]",
    "[object Pages]",
  ],
  ["PROMISE", { dataType: "PROMISE", response: "Promise" }, "Promise", "Promise"],
  ["INSTANCE", { dataType: "INSTANCE", response: { className: "Socket" } }, "Socket", "Socket"],
  [
    "INSTANCE text",
    { dataType: "INSTANCE", response: { className: "URL", text: "http://x/" } },
    "URL [http://x/]",
    "http://x/",
  ],
  ["FILE", { dataType: "FILE", response: "C:\\a.txt" }, "File [C:\\a.txt]", "C:\\a.txt"],
  ["FOLDER", { dataType: "FOLDER", response: "/Users/v" }, "Folder [/Users/v]", "/Users/v"],
  ["UNITVALUE", { dataType: "UNITVALUE", response: "12 mm" }, "UnitValue [12 mm]", "12 mm"],
  ["UKN", { dataType: "UKN", response: "odd" }, "odd", "odd"],
  [
    "FUNCTION",
    { dataType: "FUNCTION", response: { name: "f", source: "function f() {}" } },
    "ƒ f()",
    "function f() {}",
  ],
  ["FUNCTION no source", { dataType: "FUNCTION", response: { name: "g" } }, "ƒ g()", "ƒ g()"],
  [
    "ERROR (data)",
    { dataType: "ERROR", response: { name: "TypeError", message: "bad", line: 3 } },
    "TypeError: bad",
    "TypeError: bad (line 3)",
  ],
  ["NTD", NTD, notSent(4), notSent(4)],
];

describe("copy: every leaf kind", () => {
  it.each(LEAVES)("%s as text, in a tree", (_k, env, inTree) => {
    expect(text(obj({ v: env }))).toBe(`Object\n  v: ${inTree}`);
  });

  it.each(LEAVES)("%s as JSON", (_k, env, _t, value) => {
    expect(json(env)).toEqual(value);
  });

  it("a string on its own is its bare text, not quoted", () => {
    expect(text(S('say "hi"'))).toBe('say "hi"');
  });

  it("a long string is copied whole", () => {
    const long = "x".repeat(100_000);
    expect(text(S(long))).toHaveLength(100_000);
    expect(json(S(long))).toBe(long);
  });

  it("undefined: on its own JSON is null; in an object the key goes; in an array null", () => {
    expect(copyAsJson(U, O)).toBe("null");
    expect(json(obj({ a: U, b: N(1) }))).toEqual({ b: 1 });
    expect(json(arr(U, N(1)))).toEqual([null, 1]);
    expect(text(obj({ a: U }))).toBe("Object\n  a: undefined");
  });

  it("a date: the engine's text as text, ISO in JSON when it parses", () => {
    const d: Envelope = { dataType: "DATE", response: "2026-10-14T10:00:00Z" };
    expect(text(obj({ d }))).toBe("Object\n  d: 2026-10-14T10:00:00Z");
    expect(json(d)).toBe("2026-10-14T10:00:00.000Z");
  });

  it("a date whose text does not parse stays that text in JSON (negative)", () => {
    expect(json({ dataType: "DATE", response: "not a date" })).toBe("not a date");
  });

  it("XML: on its own its source, in a tree after XML, its lines indented", () => {
    const x: Envelope = { dataType: "XML", response: "<a>\n  <b/>\n</a>" };
    expect(text(x)).toBe("<a>\n  <b/>\n</a>");
    expect(text(obj({ x }))).toBe("Object\n  x: XML <a>\n      <b/>\n    </a>");
    expect(json(x)).toBe("<a>\n  <b/>\n</a>");
  });
});

describe("copy: containers", () => {
  const tree = obj({ name: S("doc"), pages: arr(N(1), obj({ deep: B(true) })) });

  it("as text: indented key: value lines, every level sent, expanded or not", () => {
    expect(text(tree)).toBe(
      [
        "Object",
        '  name: "doc"',
        "  pages: Array(2)",
        "    0: 1",
        "    1: Object",
        "      deep: true",
      ].join("\n"),
    );
  });

  it("as JSON: plain JSON, not tagged", () => {
    expect(json(tree)).toEqual({ name: "doc", pages: [1, { deep: true }] });
    expect(copyAsJson(tree, O)).not.toContain("dataType");
  });

  it("an object of a class names it as text, and JSON drops the name", () => {
    expect(text(obj({ a: N(1) }, "Foo"))).toBe('Object "Foo"\n  a: 1');
    expect(json(obj({ a: N(1) }, "Foo"))).toEqual({ a: 1 });
  });

  it("empty containers", () => {
    expect(text(arr())).toBe("Array(0)");
    expect(text(obj({}))).toBe("Object");
    expect(json(arr())).toEqual([]);
    expect(json(obj({}))).toEqual({});
  });

  it("a Map with string keys is a JSON object; as text key => value", () => {
    const m: Envelope = {
      dataType: "MAP",
      response: [
        [S("a"), N(1)],
        [S("b"), arr(N(2))],
      ],
    };
    expect(json(m)).toEqual({ a: 1, b: [2] });
    expect(text(m)).toBe('Map(2)\n  "a" => 1\n  "b" => Array(1)\n    0: 2');
  });

  it("a Map with any other key is a JSON array of pairs (negative)", () => {
    const m: Envelope = {
      dataType: "MAP",
      response: [
        [S("a"), N(1)],
        [N(2), N(3)],
      ],
    };
    expect(json(m)).toEqual([
      ["a", 1],
      [2, 3],
    ]);
  });

  it("a Set is a JSON array", () => {
    const s: Envelope = { dataType: "SET", response: [N(1), S("x")] };
    expect(json(s)).toEqual([1, "x"]);
    expect(text(s)).toBe('Set(2)\n  0: 1\n  1: "x"');
  });

  it("a Reflection and a ReflectionInfo", () => {
    const r: Envelope = {
      dataType: "REFLECTION",
      response: { name: "Page", members: { description: S("A page.") } },
    };
    expect(text(r)).toBe('Reflection [Page]\n  description: "A page."');
    expect(json(r)).toEqual({ name: "Page", description: "A page." });
    const i: Envelope = {
      dataType: "REFLINFO",
      response: { name: "bounds", type: "readwrite", dataType: "Array", members: {} },
    };
    expect(text(i)).toBe('ReflectionInfo [bounds]\n  type: "readwrite"\n  dataType: "Array"');
    expect(json(i)).toEqual({ name: "bounds", type: "readwrite", dataType: "Array" });
  });

  it("a Max depth cut says so in both forms, never passes for the whole", () => {
    const cut = obj({ a: obj({ b: NTD }) });
    expect(text(cut)).toBe(`Object\n  a: Object\n    b: ${notSent(4)}`);
    expect(json(cut)).toEqual({ a: { b: notSent(4) } });
    expect(copyAsText(cut, { maxDepth: 9 })).toContain("Max depth (9)");
  });

  it("isIncomplete finds a cut at any depth, and none where there is none (negative)", () => {
    expect(isIncomplete(obj({ a: arr(N(1), NTD) }))).toBe(true);
    expect(isIncomplete({ dataType: "MAP", response: [[S("k"), NTD]] })).toBe(true);
    expect(isIncomplete(obj({ a: arr(N(1)) }))).toBe(false);
    expect(isIncomplete(S("NESTING TOO DEEP"))).toBe(false);
  });

  it("a malformed child is copied as its raw text, not a crash (negative)", () => {
    const bad = { dataType: "ARRAY", response: [{ nope: 1 }] } as unknown as Envelope;
    expect(text(bad)).toBe('Array(1)\n  0: {"nope":1}');
    expect(json(bad)).toEqual(['{"nope":1}']);
  });
});

describe("copy: a thrown error", () => {
  const err: Envelope = {
    dataType: "ERROR",
    response: { name: "Error", message: "boom", line: 3, stack: "at inner\nat main" },
  };

  it("as text: its line and its stack", () => {
    expect(copyAsText(err, { ...O, thrown: true })).toBe("Error: boom (line 3)\nat inner\nat main");
  });

  it("as JSON: one string with its line", () => {
    expect(JSON.parse(copyAsJson(err, { ...O, thrown: true }))).toBe("Error: boom (line 3)");
  });

  it("the same error as data has no stack in its text (negative)", () => {
    expect(copyAsText(err, O)).toBe("Error: boom");
  });
});

describe("copy: a log line", () => {
  it("as text: its parts as copied alone, joined by a space, no level", () => {
    expect(logAsText([S("doc:"), obj({ pages: N(1) })], O)).toBe("doc: Object\n  pages: 1");
  });

  it("as JSON: its one part, or the list of them", () => {
    expect(JSON.parse(logAsJson([N(1)], O))).toBe(1);
    expect(JSON.parse(logAsJson([S("a"), U, N(2)], O))).toEqual(["a", null, 2]);
  });
});

describe("copy: file paths", () => {
  const uxpFile = (extra: Record<string, Envelope>): Envelope =>
    obj({ isFile: B(true), name: S("C:\\x\\a.indd"), ...extra }, "n");

  it("an ES File or Folder: its fsName", () => {
    expect(nativePathOf({ dataType: "FILE", response: "C:\\a.txt" })).toBe("C:\\a.txt");
    expect(nativePathOf({ dataType: "FOLDER", response: "/Users/v" })).toBe("/Users/v");
  });

  it("a UXP file entry: its nativePath child, when it was sent", () => {
    expect(nativePathOf(uxpFile({ nativePath: S("C:\\x\\a.indd") }))).toBe("C:\\x\\a.indd");
    const folder = obj({ isFolder: B(true), nativePath: S("C:\\x") });
    expect(nativePathOf(folder)).toBe("C:\\x");
  });

  it("no path sent, or not a file entry: no path (negative)", () => {
    expect(nativePathOf(uxpFile({}))).toBeUndefined();
    expect(nativePathOf(uxpFile({ nativePath: NTD }))).toBeUndefined();
    expect(nativePathOf(obj({ nativePath: S("C:\\x") }))).toBeUndefined();
    expect(nativePathOf(obj({ isFile: B(false), nativePath: S("C:\\x") }))).toBeUndefined();
    expect(nativePathOf(S("C:\\x"))).toBeUndefined();
    expect(nativePathOf({ dataType: "NATIVE", response: "File" })).toBeUndefined();
  });

  it("escaped: a quoted JS string literal", () => {
    expect(escapedPath("C:\\Users\\vlad\\a b.txt")).toBe('"C:\\\\Users\\\\vlad\\\\a b.txt"');
    expect(escapedPath('/a/"q"')).toBe('"/a/\\"q\\""');
    expect(escapedPath("/a\u2028b")).toBe('"/a\\u2028b"');
  });

  it("ExtendScript: a drive, a UNC share, a macOS path", () => {
    expect(extendScriptPath("C:\\Users\\vlad\\a b.txt")).toBe("/C/Users/vlad/a b.txt");
    expect(extendScriptPath("d:\\x")).toBe("/d/x");
    expect(extendScriptPath("C:\\")).toBe("/C/");
    expect(extendScriptPath("\\\\server\\share\\f.indd")).toBe("//server/share/f.indd");
    expect(extendScriptPath("/Users/vlad/a b.txt")).toBe("/Users/vlad/a b.txt");
  });
});

describe("copy: size", () => {
  it("counts UTF-8 bytes and names megabytes", () => {
    expect(byteSize("aé")).toBe(3);
    expect(formatSize(1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(formatSize(12.4 * 1024 * 1024)).toBe("12 MB");
  });
});

describe("copy: enum values", () => {
  const E: Envelope = { dataType: "ENUM", response: "A.X| B.X" };
  const enumName = (text: string, scope: { hint: { prop?: string } }) =>
    `${text}@${scope.hint.prop ?? "-"}`;

  it("each enum is named by where it sits: an object's key, an array's items inherit it", () => {
    const tree = obj({ mode: E, list: arr(E) });
    expect(JSON.parse(copyAsJson(tree, { ...O, enumName }))).toEqual({
      mode: "A.X| B.X@mode",
      list: ["A.X| B.X@list"],
    });
  });

  it("a Map's entries are unplaced", () => {
    const m: Envelope = { dataType: "MAP", response: [[S("k"), E]] };
    expect(copyAsText(m, { ...O, enumName })).toBe('Map(1)\n  "k" => A.X| B.X@-');
  });

  it("without a namer, the engine's text (negative)", () => {
    expect(copyAsText(obj({ mode: E }), O)).toBe("Object\n  mode: A.X| B.X");
  });
});

describe("copy: a key named __proto__ is copied like any other", () => {
  const raw = (e: Envelope) => copyAsJson(e, O);
  const withProto = (): Record<string, Envelope> =>
    JSON.parse(
      '{"__proto__":{"dataType":"NUMBER","response":1},"a":{"dataType":"NUMBER","response":2}}',
    );

  it("in an object", () => {
    expect(raw(obj(withProto()))).toBe('{\n  "__proto__": 1,\n  "a": 2\n}');
  });

  it("in a Map with string keys", () => {
    const map: Envelope = {
      dataType: "MAP",
      response: [
        [S("__proto__"), N(1)],
        [S("a"), N(2)],
      ],
    };
    expect(raw(map)).toBe('{\n  "__proto__": 1,\n  "a": 2\n}');
  });

  it("in a reflection's members", () => {
    const refl = {
      dataType: "REFLECTION",
      response: { name: "R", members: withProto() },
    } as unknown as Envelope;
    expect(raw(refl)).toBe('{\n  "name": "R",\n  "__proto__": 1,\n  "a": 2\n}');
  });

  it("an object without one copies as before (negative)", () => {
    expect(raw(obj({ a: N(2), b: S("x") }))).toBe('{\n  "a": 2,\n  "b": "x"\n}');
  });
});
