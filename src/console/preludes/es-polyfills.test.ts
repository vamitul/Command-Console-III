import { describe, expect, it } from "vite-plus/test";
import { ES_POLYFILLS_FN } from "./es-polyfills";
import { ES_ENGINE } from "./es-prelude";

/**
 * The fakes start with empty prototypes, so every guard installs its method. The tests call the
 * methods on real values, as user code does in ExtendScript.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

interface FakeCtor {
  prototype: Record<string, any>;
  [key: string]: any;
}

interface FakeGlobalObject {
  JSON?: {
    stringify: (value: unknown, replacer?: unknown, space?: unknown) => string | undefined;
    parse: (text: string) => unknown;
  };
  Map?: any;
  Set?: any;
  WeakMap?: any;
  WeakSet?: any;
}

function installOnFakes() {
  const ctor = (): FakeCtor => {
    const f = function () {};
    return f as unknown as FakeCtor;
  };
  // Date.now is `+new Date()`, so the fake must construct something that converts to a number.
  const fakeDate = function () {
    return new Date(2020, 0, 1);
  } as unknown as FakeCtor;

  const g = {
    Array: ctor(),
    String: ctor(),
    Object: ctor(),
    Function: ctor(),
    Date: fakeDate,
    Number: ctor(),
    // ES3 has these, and the polyfills build on them.
    Math: {
      pow: Math.pow,
      log: Math.log,
      sqrt: Math.sqrt,
      LN2: Math.LN2,
      LN10: Math.LN10,
    } as Record<string, any>,
    global: {} as FakeGlobalObject,
  };
  // eslint-disable-next-line no-implied-eval -- executing the polyfill source is the point of the test
  const install = new Function(`return ${ES_POLYFILLS_FN}`)() as (globals: unknown) => unknown[];
  const added = install(g);
  return Object.assign(g, { added, again: () => install(g) });
}

const REGRESSION = { tags: ["regression"] };

describe("ES polyfill installer (executed for real)", () => {
  // The engine marks what the installer returns.
  it("returns each function and object it added, as installed", () => {
    const g = installOnFakes();
    for (const v of [
      g.Array.prototype.forEach,
      g.Array.isArray,
      g.Object.keys,
      g.String.prototype.trim,
      g.Function.prototype.bind,
      g.Date.prototype.toISOString,
      g.Math.trunc,
      g.global.Map,
      g.global.Set,
      g.global.JSON,
      g.global.JSON?.stringify,
      g.global.JSON?.parse,
    ]) {
      expect(g.added).toContain(v);
    }
    for (const v of g.added) expect(["function", "object"]).toContain(typeof v);
  });

  it("returns nothing on a run that finds everything in place (negative)", () => {
    expect(installOnFakes().again()).toEqual([]);
  });

  it("returns no number constant and no native it only points at (negative)", () => {
    const g = installOnFakes();
    expect(g.Number.MAX_SAFE_INTEGER).toBe(9007199254740991);
    expect(g.added).not.toContain(9007199254740991);
    expect(g.Number.parseInt).toBe(parseInt);
    expect(g.added).not.toContain(parseInt);
    expect(g.added).not.toContain(parseFloat);
  });

  it("installs the array iteration methods (forEach/map/filter/reduce)", () => {
    const { Array: A } = installOnFakes();
    const seen: number[] = [];
    A.prototype.forEach.call([1, 2, 3], (v: number) => seen.push(v * 10));
    expect(seen).toEqual([10, 20, 30]);
    expect(A.prototype.map.call([1, 2, 3], (v: number) => v * 2)).toEqual([2, 4, 6]);
    expect(A.prototype.filter.call([1, 2, 3, 4], (v: number) => v % 2 === 0)).toEqual([2, 4]);
    expect(A.prototype.reduce.call([1, 2, 3], (a: number, v: number) => a + v, 10)).toBe(16);
    expect(A.prototype.reduce.call([1, 2, 3], (a: number, v: number) => a + v)).toBe(6);
    expect(() => A.prototype.reduce.call([], (a: number, v: number) => a + v)).toThrow(TypeError);
    expect(A.prototype.reduceRight.call(["a", "b", "c"], (a: string, v: string) => a + v)).toBe(
      "cba",
    );
  });

  it("installs the array search methods, including NaN-aware includes", () => {
    const { Array: A } = installOnFakes();
    expect(A.prototype.indexOf.call([5, 6, 7, 6], 6)).toBe(1);
    expect(A.prototype.indexOf.call([5, 6, 7], 9)).toBe(-1);
    expect(A.prototype.lastIndexOf.call([5, 6, 7, 6], 6)).toBe(3);
    expect(A.prototype.some.call([1, 3, 4], (v: number) => v % 2 === 0)).toBe(true);
    expect(A.prototype.every.call([1, 3, 4], (v: number) => v % 2 === 0)).toBe(false);
    expect(A.prototype.find.call([1, 3, 4], (v: number) => v > 2)).toBe(3);
    expect(A.prototype.findIndex.call([1, 3, 4], (v: number) => v > 2)).toBe(1);
    expect(A.prototype.includes.call([1, NaN, 3], NaN)).toBe(true);
    expect(A.prototype.includes.call([1, 2, 3], 4)).toBe(false);
  });

  it("installs Array.isArray and array-like Array.from", () => {
    const { Array: A } = installOnFakes();
    expect(A.isArray([1, 2])).toBe(true);
    expect(A.isArray({ length: 2 })).toBe(false);
    expect(A.from({ length: 2, 0: "a", 1: "b" })).toEqual(["a", "b"]);
    expect(A.from("hi")).toEqual(["h", "i"]);
    expect(A.from([1, 2], (v: number) => v * 3)).toEqual([3, 6]);
  });

  it("installs Object.keys/values/entries/assign over own enumerable props only", () => {
    const { Object: O } = installOnFakes();
    const proto = { inherited: 1 };
    const obj = Object.create(proto) as Record<string, number>;
    obj.a = 1;
    obj.b = 2;
    expect(O.keys(obj)).toEqual(["a", "b"]);
    expect(O.values(obj)).toEqual([1, 2]);
    expect(O.entries(obj)).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
    expect(O.assign({ a: 0 }, { a: 1 }, null, { b: 2 })).toEqual({ a: 1, b: 2 });
  });

  it("installs Object.create with prototype chaining and descriptor values", () => {
    const { Object: O } = installOnFakes();
    const proto = { greet: () => "hi" };
    const obj = O.create(proto, { x: { value: 42 } }) as { greet: () => string; x: number };
    expect(obj.greet()).toBe("hi");
    expect(obj.x).toBe(42);
    expect(Object.getPrototypeOf(obj)).toBe(proto);
  });

  it("installs Function.prototype.bind with this-binding and partial application", () => {
    const { Function: F } = installOnFakes();
    function report(this: { name: string }, a: number, b: number) {
      return `${this.name}:${a + b}`;
    }
    const bound = F.prototype.bind.call(report, { name: "ctx" }, 1) as (b: number) => string;
    expect(bound(2)).toBe("ctx:3");
  });

  it("installs the string methods (trim/startsWith/endsWith/includes/repeat/pad)", () => {
    const { String: S } = installOnFakes();
    expect(S.prototype.trim.call("  padded\t\n ")).toBe("padded");
    expect(S.prototype.startsWith.call("hello", "he")).toBe(true);
    expect(S.prototype.startsWith.call("hello", "lo")).toBe(false);
    expect(S.prototype.endsWith.call("hello", "lo")).toBe(true);
    expect(S.prototype.endsWith.call("hello", "longer-than-string")).toBe(false);
    expect(S.prototype.includes.call("hello", "ell")).toBe(true);
    expect(S.prototype.repeat.call("ab", 3)).toBe("ababab");
    expect(() => S.prototype.repeat.call("ab", -1)).toThrow(RangeError);
    expect(S.prototype.padStart.call("5", 3, "0")).toBe("005");
    expect(S.prototype.padEnd.call("5", 3, "0")).toBe("500");
    expect(S.prototype.padStart.call("longer", 3, "0")).toBe("longer");
  });

  it("installs Date.now and ISO serialization on the Date prototype", () => {
    const { Date: D } = installOnFakes();
    expect(typeof D.now()).toBe("number");
    const iso = D.prototype.toISOString.call(new Date(Date.UTC(2026, 6, 17, 9, 5, 3, 42)));
    expect(iso).toBe("2026-07-17T09:05:03.042Z");
    expect(D.prototype.toJSON.call(new Date(Date.UTC(2026, 6, 17)))).toBe(
      "2026-07-17T00:00:00.000Z",
    );
  });

  it("installs the Number and Math helpers", () => {
    const { Number: N, Math: M } = installOnFakes();
    expect(N.isNaN(NaN)).toBe(true);
    expect(N.isNaN("nope")).toBe(false);
    expect(N.isFinite(42)).toBe(true);
    expect(N.isFinite("42")).toBe(false);
    expect(N.isInteger(3)).toBe(true);
    expect(N.isInteger(3.5)).toBe(false);
    expect(M.trunc(3.7)).toBe(3);
    expect(M.trunc(-3.7)).toBe(-3);
    expect(M.sign(-5)).toBe(-1);
    expect(M.sign(5)).toBe(1);
    expect(M.sign(0)).toBe(0);
  });

  it("creates a global JSON with a faithful stringify", () => {
    const { global } = installOnFakes();
    const J = global.JSON;
    expect(J).toBeDefined();
    if (!J) return;
    expect(J.stringify({ a: 1, b: [true, null, "x"] })).toBe('{"a":1,"b":[true,null,"x"]}');
    expect(J.stringify('quote " and \n newline')).toBe('"quote \\" and \\n newline"');
    expect(J.stringify({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(J.stringify([undefined, 1])).toBe("[null,1]");
    expect(J.stringify({ a: 1 }, null, 2)).toBe('{\n  "a": 1\n}');
  });

  it("creates a global JSON.parse that round-trips and rejects non-JSON", () => {
    const { global } = installOnFakes();
    const J = global.JSON;
    if (!J) throw new Error("JSON was not created");
    const source = { n: 1.5, s: "text", ok: true, gone: null, list: [1, { deep: "yes" }] };
    expect(J.parse(J.stringify(source) as string)).toEqual(source);
    expect(() => J.parse("evil()")).toThrow();
    expect(() => J.parse('{"a": evil()}')).toThrow();
  });

  it("leaves pre-existing implementations untouched (guards)", () => {
    const marker = () => "native";
    const g = installOnFakes();
    const g2 = {
      ...g,
      Array: { prototype: { forEach: marker } },
      global: { JSON: { stringify: marker, parse: marker } },
    };
    // eslint-disable-next-line no-implied-eval -- executing the polyfill source is the point of the test
    const install = new Function(`return ${ES_POLYFILLS_FN}`)() as (globals: unknown) => void;
    install(g2);
    expect(g2.Array.prototype.forEach).toBe(marker);
    expect(g2.global.JSON.stringify).toBe(marker);
    expect(g2.global.JSON.parse).toBe(marker);
  });

  it("installs a value-only Object.defineProperty sham for Babel's class helpers", () => {
    const { Object: O } = installOnFakes();
    const obj: Record<string, unknown> = {};
    O.defineProperty(obj, "x", { value: 42, enumerable: false, writable: true });
    expect(obj.x).toBe(42);
    expect(O.defineProperty(obj, "y", { value: 1 })).toBe(obj);
    // ES3 has no accessors: it must throw, not ignore them.
    expect(() => O.defineProperty(obj, "z", { get: () => 1 })).toThrow(TypeError);
    O.defineProperties(obj, { a: { value: "A" }, b: { value: "B" } });
    expect(obj.a).toBe("A");
    expect(obj.b).toBe("B");
  });

  // Babel's class helpers lock the prototype with a descriptor that has no value. Assigning the
  // missing value would wipe the prototype.
  it("leaves an existing value alone for a descriptor without value", REGRESSION, () => {
    const { Object: O } = installOnFakes();
    function Klass() {}
    const proto = Klass.prototype as Record<string, unknown>;
    O.defineProperty(proto, "hi", { value: () => "hi", writable: true });
    expect(O.defineProperty(Klass, "prototype", { writable: false })).toBe(Klass);
    expect(Klass.prototype).toBe(proto);
    expect(typeof proto.hi).toBe("function");
    const obj: Record<string, unknown> = { a: 1, b: 2 };
    O.defineProperty(obj, "a", { value: undefined });
    expect(obj).toHaveProperty("a", undefined);
    O.defineProperty(obj, "b", { enumerable: false, configurable: true });
    expect(obj.b).toBe(2);
    O.defineProperty(obj, "c", {});
    expect(obj).toHaveProperty("c", undefined);
  });

  it("rejects a descriptor that is not an object, by name", REGRESSION, () => {
    const { Object: O } = installOnFakes();
    for (const bad of [undefined, null, 1, "value"]) {
      let caught: unknown;
      try {
        O.defineProperty({}, "x", bad);
      } catch (e) {
        caught = e;
      }
      expect(caught, String(bad)).toMatchObject({
        name: "TypeError",
        message: expect.stringMatching(/must be an object/),
      });
    }
    const obj: Record<string, unknown> = { k: 3 };
    O.defineProperty(obj, "k", () => {});
    expect(obj.k).toBe(3);
  });

  it("installs the descriptor/prototype introspection shams and freeze no-ops", () => {
    const { Object: O } = installOnFakes();
    expect(O.getOwnPropertyDescriptor({ a: 1 }, "a")).toEqual({
      value: 1,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    expect(O.getOwnPropertyDescriptor({ a: 1 }, "b")).toBeUndefined();
    const proto = { m: () => 1 };
    expect(O.getPrototypeOf(Object.create(proto))).toBe(proto);
    expect(O.getOwnPropertyNames({ a: 1, b: 2 })).toEqual(["a", "b"]);
    const frozen = { a: 1 };
    expect(O.freeze(frozen)).toBe(frozen);
    expect(O.isFrozen(frozen)).toBe(false);
    expect(O.seal(frozen)).toBe(frozen);
    expect(O.preventExtensions(frozen)).toBe(frozen);
  });

  it("creates a global Map shim with full CRUD, NaN keys, and array-returning iteration", () => {
    const { global } = installOnFakes();
    const m = new global.Map([
      ["a", 1],
      ["b", 2],
    ]);
    expect(m.size).toBe(2);
    expect(m.get("a")).toBe(1);
    expect(m.set("a", 10)).toBe(m);
    expect(m.get("a")).toBe(10);
    expect(m.size).toBe(2);
    expect(m.has("b")).toBe(true);
    expect(m.get("missing")).toBeUndefined();
    m.set(NaN, "not-a-number");
    expect(m.get(NaN)).toBe("not-a-number");
    expect(m.delete("b")).toBe(true);
    expect(m.delete("b")).toBe(false);
    expect(m.size).toBe(2);
    expect(m.keys()).toEqual(["a", NaN]);
    expect(m.values()).toEqual([10, "not-a-number"]);
    expect(m.entries()).toEqual([
      ["a", 10],
      [NaN, "not-a-number"],
    ]);
    const seen: unknown[] = [];
    m.forEach((v: unknown, k: unknown) => seen.push([k, v]));
    expect(seen).toHaveLength(2);
    m.clear();
    expect(m.size).toBe(0);
  });

  it("creates a global Set shim that dedupes, plus WeakMap/WeakSet aliases", () => {
    const { global } = installOnFakes();
    const s = new global.Set([1, 2, 2, 3]);
    expect(s.size).toBe(3);
    expect(s.add(2)).toBe(s);
    expect(s.size).toBe(3);
    expect(s.has(3)).toBe(true);
    expect(s.delete(3)).toBe(true);
    expect(s.has(3)).toBe(false);
    expect(s.values()).toEqual([1, 2]);
    expect(s.keys()).toEqual([1, 2]);
    const seen: unknown[] = [];
    s.forEach((v: unknown) => seen.push(v));
    expect(seen).toEqual([1, 2]);
    expect(global.WeakMap).toBe(global.Map);
    expect(global.WeakSet).toBe(global.Set);
  });

  it("installs the newer array methods (flat/flatMap/at/fill/findLast)", () => {
    const { Array: A } = installOnFakes();
    expect(A.prototype.flat.call([1, [2, [3, [4]]]])).toEqual([1, 2, [3, [4]]]);
    expect(A.prototype.flat.call([1, [2, [3, [4]]]], Infinity)).toEqual([1, 2, 3, 4]);
    expect(A.prototype.flatMap.call([1, 2], (v: number) => [v, v * 10])).toEqual([1, 10, 2, 20]);
    expect(A.prototype.at.call([1, 2, 3], -1)).toBe(3);
    expect(A.prototype.at.call([1, 2, 3], 0)).toBe(1);
    expect(A.prototype.at.call([1, 2, 3], 5)).toBeUndefined();
    expect(A.prototype.fill.call([1, 2, 3, 4], 0, 1, 3)).toEqual([1, 0, 0, 4]);
    expect(A.prototype.findLast.call([1, 2, 3, 2], (v: number) => v === 2)).toBe(2);
    expect(A.prototype.findLastIndex.call([1, 2, 3, 2], (v: number) => v === 2)).toBe(3);
    expect(A.prototype.findLastIndex.call([1, 2], (v: number) => v === 9)).toBe(-1);
  });

  it("installs the newer string methods (replaceAll/trimStart/trimEnd/at)", () => {
    const { String: S } = installOnFakes();
    expect(S.prototype.replaceAll.call("a-b-c", "-", "+")).toBe("a+b+c");
    expect(S.prototype.replaceAll.call("aaa", "aa", "b")).toBe("ba");
    expect(S.prototype.replaceAll.call("x1x2", "x", (m: string, i: number) => `[${i}]`)).toBe(
      "[0]1[2]2",
    );
    expect(S.prototype.replaceAll.call("a-b", /-/g, "+")).toBe("a+b");
    expect(S.prototype.trimStart.call("  hi  ")).toBe("hi  ");
    expect(S.prototype.trimEnd.call("  hi  ")).toBe("  hi");
    expect(S.prototype.at.call("abc", -1)).toBe("c");
    expect(S.prototype.at.call("abc", 1)).toBe("b");
    expect(S.prototype.at.call("abc", 9)).toBeUndefined();
  });

  it("teaches Array.from and Object.fromEntries the Map/Set shims", () => {
    const { Array: A, Object: O, global } = installOnFakes();
    const m = new global.Map([
      ["a", 1],
      ["b", 2],
    ]);
    expect(A.from(m)).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
    expect(A.from(new global.Set([3, 3, 4]))).toEqual([3, 4]);
    expect(
      O.fromEntries([
        ["a", 1],
        ["b", 2],
      ]),
    ).toEqual({ a: 1, b: 2 });
    expect(O.fromEntries(m)).toEqual({ a: 1, b: 2 });
  });

  it("installs the Number statics and the Math extras", () => {
    const { Number: N, Math: M } = installOnFakes();
    expect(N.parseInt("42px")).toBe(42);
    expect(N.parseFloat("3.5cm")).toBe(3.5);
    expect(N.MAX_SAFE_INTEGER).toBe(9007199254740991);
    expect(N.MIN_SAFE_INTEGER).toBe(-9007199254740991);
    expect(N.EPSILON).toBeGreaterThan(0);
    expect(N.isSafeInteger(42)).toBe(true);
    expect(N.isSafeInteger(2 ** 53)).toBe(false);
    expect(M.cbrt(27)).toBeCloseTo(3);
    expect(M.cbrt(-8)).toBeCloseTo(-2);
    expect(M.log2(8)).toBeCloseTo(3);
    expect(M.log10(1000)).toBeCloseTo(3);
    expect(M.hypot(3, 4)).toBeCloseTo(5);
  });

  // ExtendScript shows a constructed subclass as "Error", so the polyfills must assign
  // the name. Node shows the right name either way, so the next test checks the source.
  it("names every error it throws", { tags: ["regression"] }, () => {
    const { Array: A, String: S, Object: O, global } = installOnFakes();
    const thrown = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return e as Error;
      }
      throw new Error("expected a throw");
    };
    const sum = (a: number, v: number) => a + v;
    expect(thrown(() => A.prototype.reduce.call([], sum))).toMatchObject({
      name: "TypeError",
      message: "Reduce of empty array with no initial value",
    });
    expect(thrown(() => A.prototype.reduceRight.call([], sum)).name).toBe("TypeError");
    expect(thrown(() => S.prototype.repeat.call("ab", -1)).name).toBe("RangeError");
    expect(thrown(() => O.defineProperty({}, "z", { set: () => {} }))).toMatchObject({
      name: "TypeError",
      message: expect.stringMatching(/accessor/),
    });
    expect(thrown(() => global.JSON?.parse("evil()")).name).toBe("SyntaxError");
    expect(A.prototype.reduce.call([], sum, 7)).toBe(7);
    expect(A.prototype.reduceRight.call([], sum, 7)).toBe(7);
    expect(S.prototype.repeat.call("ab", 0)).toBe("");
    expect(global.JSON?.parse("[]")).toEqual([]);
  });

  it("never throws a constructed Error subclass in engine source", { tags: ["regression"] }, () => {
    const bare = /throw\s+new\s+\w+Error\b/;
    expect(ES_POLYFILLS_FN).not.toMatch(bare);
    expect(ES_ENGINE).not.toMatch(bare);
    expect('throw new TypeError("x")').toMatch(bare);
    expect("throw new RangeError('x')").toMatch(bare);
    expect('throw new Error("x")').not.toMatch(bare);
  });

  // A quick check; es-source.test.ts parses both strings as ES3.
  it("is ES3-safe source (no modern syntax the engine would choke on)", () => {
    for (const source of [ES_POLYFILLS_FN, ES_ENGINE]) {
      expect(source).not.toContain("=>");
      expect(source).not.toContain("const ");
      expect(source).not.toContain("let ");
      expect(source).not.toContain("...");
    }
  });

  it("is embedded in the ExtendScript engine script before the executor", () => {
    expect(ES_ENGINE).toContain(ES_POLYFILLS_FN);
    expect(ES_ENGINE.indexOf(ES_POLYFILLS_FN)).toBeLessThan(ES_ENGINE.indexOf("__cc3Exec"));
  });
});
