import { ARG_DAMAGED, ARG_DECODE_FN } from "../script-args";

/**
 * Cleans a thrown error's stack, as cleanStack does on ExtendScript. It keeps the user's
 * frames, and a native one (`Array.map`) only when user code called it.
 *
 * `offset` is the number of compiled lines before the command's line 1, and `initBase` the number
 * before the init script's line 1 (0 when the body holds no init). The answer has `line` when the
 * first user frame is in the command, or `initLine` when it is in the init script.
 *
 * It is text because it is spliced into the engine script; the unit tests evaluate it as it is.
 */
export const UXP_STACK_FN = String.raw`((stack, offset, initBase) => {
  const MAX = 20;
  // A frame of the compiled command. Its name and its eval site hold no other eval: that
  // would be code the command itself compiled with eval or Function.
  const USER = /^\s*at ((?:(?! \(eval at ).)*) \(eval at <anonymous> \((.*)\), <anonymous>:(\d+):\d+\)$/;
  const NATIVE = /^\s*at (.+?) \(<anonymous>\)$/;
  const FRAME = /^\s*at /;
  const out = [];
  let pending = [];
  let line;
  let initLine;
  let seen = false;
  let lone = true;
  for (const ln of stack.split("\n")) {
    const u = USER.exec(ln);
    if (u && !u[2].includes("eval at <anonymous> (")) {
      const raw = Number(u[3]);
      const isAsync = u[1].startsWith("async ");
      const bare = isAsync ? u[1].slice(6) : u[1];
      const label = (isAsync ? "async " : "") +
        (bare === "Object.eval" ? "<top level>" : (bare === "eval" ? "<anonymous>" : bare));
      const inInit = raw <= offset && initBase > 0 && raw > initBase;
      const where = raw > offset
        ? "line " + (raw - offset)
        : (inInit ? "init script line " + (raw - initBase) : "");
      if (!seen) {
        seen = true;
        if (raw > offset) line = raw - offset;
        else if (inInit) initLine = raw - initBase;
      }
      if (pending.length || bare !== "Object.eval" || out.length) lone = false;
      out.push(...pending);
      pending = [];
      out.push("    at " + label + (where ? " (" + where + ")" : ""));
      continue;
    }
    if (!FRAME.test(ln)) continue; // the message, or anything that is not a frame
    const n = NATIVE.exec(ln);
    if (n) pending.push("    at " + n[1] + " (native)");
    else if (/\(eval at /.test(ln)) pending.push("    at " + ln.replace(/^\s*at /, "").replace(/ \(eval at .*$/, "") + " (eval code)");
  }
  if (!out.length || (out.length === 1 && lone)) return { line, initLine, stack: undefined };
  const kept = out.length > MAX
    ? out.slice(0, MAX).concat(["    ... " + (out.length - MAX) + " more"])
    : out;
  return { line, initLine, stack: kept.join("\n") };
})`;

/**
 * The UXP console engine, with the same envelopes as es-prelude.ts. Args, strings encoded
 * (script-args.ts): [0] the bridge-file path, [1] the init script, [2] the code, [3] the reset flag
 * (not read: the context is fresh per call), [4] the undo name ("" for one undo step per DOM
 * change), [5] the nesting depth, [6] not read (ExtendScript only), [7] and [8] "sync"
 * when the code and the init script have no top-level await (awaits.ts), [9] the sandbox
 * copy's id.
 *
 * Nothing may throw out of it: InDesign shows an uncaught throw in a modal error box.
 * doScript does not block the panel here, so it shows each log line as it is written.
 */
export const UXP_ENGINE = `
const __fs = require("fs");
const __id = require("indesign");
const __app = __id.app;
const __args = require("uxp").script.args;
// An argument that did not decode is null, and the command does not run. The context is
// fresh per call, so this unescape is the native one.
const __decodeArg = ${ARG_DECODE_FN}(unescape);
const __bridgePath = __decodeArg(__args[0]);
// UXP hands over a number or null as text ("5", "null"), so only an absolute path is the
// host's file. Without one nothing is written.
const __noBridge = __bridgePath === null || !/^(?:[A-Za-z]:)?[\\\\/]/.test(__bridgePath);
const __initSrc = __decodeArg(__args[1]);
const __codeSrc = __decodeArg(__args[2]);
const __undoName = __decodeArg(__args[4]);
const __argsDamaged = __noBridge || __initSrc === null || __codeSrc === null || __undoName === null;
// The sandbox copy is never the active document, so the code gets it
// by name.
const __sandboxId = typeof __args[9] === "number" || typeof __args[9] === "string" ? Number(__args[9]) : 0;
const __sandbox = Number.isSafeInteger(__sandboxId) && __sandboxId > 0
  ? __app.documents.itemByID(__sandboxId)
  : undefined;

// writeFileSync with flag "a" is this fs's only synchronous append. It throws while
// another process holds the file: the line then waits in __pending and goes out with the next.
let __pending = "";
const __flush = () => {
  if (__noBridge) return false;
  try {
    __fs.writeFileSync(__bridgePath, __pending, { encoding: "utf-8", flag: "a" });
    __pending = "";
    return true;
  } catch (e) {
    return false;
  }
};
const __send = (obj) => {
  __pending += JSON.stringify(obj) + "\\n";
  __flush();
};
// Retried for 10 s: without the done line the host waits for ever. Never throws.
const __finish = async (obj) => {
  __pending += JSON.stringify(obj) + "\\n";
  if (__noBridge) return;
  for (let i = 0; !__flush() && i < 100; i++) await new Promise((res) => setTimeout(res, 100));
};

// A thrown value can be anything, and its getters and its toString may throw. So
// these read only data properties, and turn only primitives into text.
const __dataProp = (o, key) => {
  for (let p = o; p !== null && (typeof p === "object" || typeof p === "function");
    p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, key);
    if (d) return "value" in d ? d.value : undefined;
  }
  return undefined;
};
const __text = (v) => {
  const t = typeof v;
  if (t === "string") return v;
  if (t === "number" || t === "boolean" || t === "bigint" || t === "symbol") return String(v);
  return undefined;
};
const __describeThrown = (e) => {
  if (e === null || (typeof e !== "object" && typeof e !== "function")) {
    return { name: "Error", message: String(e) }; // safe for every primitive
  }
  const message = __text(__dataProp(e, "message"));
  const ctor = __dataProp(e, "constructor");
  const ctorName = typeof ctor === "function" ? __text(__dataProp(ctor, "name")) : undefined;
  return {
    name: __text(__dataProp(e, "name")) || "Error",
    message: message !== undefined ? message : "[object " + (ctorName || "Object") + "]"
  };
};

// The prototype that every DOM value shares, and nothing else has: app's last one
// before Object.prototype.
const __domBase = (() => {
  let b = null;
  for (let p = __app !== null && typeof __app === "object" ? Object.getPrototypeOf(__app) : null;
    p !== null && p !== Object.prototype; p = Object.getPrototypeOf(p)) b = p;
  return b !== null && b !== Object.getPrototypeOf(__app) ? b : null;
})();
// The DOM's prototypes count too: calling a getter on one crashes InDesign, so none
// may reach walkObj.
const __isDom = (v) =>
  __domBase !== null && (v === __domBase || Object.prototype.isPrototypeOf.call(__domBase, v));
// A prototype has an own constructor; a DOM object has no own properties.
const __isProto = (v) => {
  const d = Object.getOwnPropertyDescriptor(v, "constructor");
  return d !== undefined && "value" in d && typeof d.value === "function";
};
const __className = (v) => {
  const ctor = __dataProp(v, "constructor");
  return (typeof ctor === "function" && __text(__dataProp(ctor, "name"))) || "Object";
};
// An Enumerator knows only its name, so its class is looked up among the exports of
// require("indesign"). Several may match: they are joined, as on ExtendScript. The
// exports and the answers are kept, as a result may hold many enums.
let __enumerations = null;
const __enumSeen = new Map();
const __enumName = (e) => {
  const key = String(e);
  const seen = __enumSeen.get(key) || [];
  for (const [other, name] of seen) if (other.equals(e)) return name;
  const name = __enumLookup(e, key);
  seen.push([e, name]);
  __enumSeen.set(key, seen);
  return name;
};
const __enumLookup = (e, key) => {
  if (__enumerations === null) {
    __enumerations = [];
    for (const k of Object.getOwnPropertyNames(__id)) {
      const d = Object.getOwnPropertyDescriptor(__id, k);
      const en = d && typeof d.get === "function" ? d.get.call(__id) : undefined;
      if (en !== null && typeof en === "object" && __className(en) === "Enumeration") __enumerations.push([k, en]);
    }
  }
  const found = [];
  for (const [k, en] of __enumerations) {
    if (!(key in en)) continue;
    const v = en[key];
    if (__isDom(v) && typeof __dataProp(v, "equals") === "function" && v.equals(e)) found.push(k + "." + key);
  }
  return found.length ? found.join("| ") : "[UnknownEnum]." + key;
};

// User code can make reading a stack throw, with a getter or an Error.prepareStackTrace of its
// own. So a stack is read only through the native getter, taken here before
// user code runs, and only while prepareStackTrace is unchanged.
const __Error = Error;
const __nativeStackGet = (() => {
  const d = Object.getOwnPropertyDescriptor(new __Error(), "stack");
  return d && typeof d.get === "function" ? d.get : null;
})();
const __pst = Object.getOwnPropertyDescriptor(__Error, "prepareStackTrace");
const __pstUnchanged = () => {
  const d = Object.getOwnPropertyDescriptor(__Error, "prepareStackTrace");
  if (d === undefined || __pst === undefined) return d === __pst;
  return d.value === __pst.value && d.get === __pst.get && d.set === __pst.set;
};
const __stackOf = (e) => {
  if (!(e instanceof __Error)) return undefined;
  const d = Object.getOwnPropertyDescriptor(e, "stack");
  if (!d) return undefined;
  if ("value" in d) return typeof d.value === "string" ? d.value : undefined;
  if (__nativeStackGet === null || d.get !== __nativeStackGet || !__pstUnchanged()) return undefined;
  // Where a prepareStackTrace is installed (Node's), this reads the message, which may throw.
  try {
    const v = d.get.call(e);
    return typeof v === "string" ? v : undefined;
  } catch (err) {
    return undefined;
  }
};
const __cleanStack = ${UXP_STACK_FN};

// Anything but a whole number from 1 to 20 is the default.
const MAXL = (() => {
  const v = __args[5];
  const n = typeof v === "number"
    ? v
    : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : 4;
})();
let nested = 0;

// One level down, under the depth guard.
const __nest = (build) => {
  nested++;
  try {
    return nested > MAXL ? { dataType: "NTD", response: "NESTING TOO DEEP" } : build();
  } finally {
    nested--;
  }
};

// NaN and the infinities go by name: JSON would make them null.
const __number = (n) => ({
  dataType: "NUMBER",
  response: Number.isNaN(n) ? "NaN" : (Number.isFinite(n) ? n : (n > 0 ? "Infinity" : "-Infinity"))
});

// A real Map or Set is known by its size getter, which throws on anything else; instanceof
// accepts Object.create(Map.prototype). Taken before user code can replace them.
const __brand = (proto) => {
  const size = Object.getOwnPropertyDescriptor(proto, "size").get;
  const forEach = proto.forEach;
  return {
    is: (v) => {
      try {
        size.call(v);
        return true;
      } catch (e) {
        return false;
      }
    },
    each: (v, fn) => forEach.call(v, fn)
  };
};
const __map = __brand(Map.prototype);
const __set = __brand(Set.prototype);
const __Promise = Promise;
const __then = Promise.prototype.then;
// Promises met in the result: one raises the "did you mean to await it?" toast.
let __promises = 0;

// What a field shows when reading it threw.
const __failed = (e) => {
  const thrown = __describeThrown(e);
  return { dataType: "UKN", response: thrown.name + ": " + thrown.message };
};
// Never throws, though a value's own toString may.
const __textOf = (v) => {
  try {
    return String(v);
  } catch (e) {
    return "[" + typeof v + "]";
  }
};

// An object's own enumerable keys, then every getter on its prototype chain, nearest first: a
// UXP class keeps its fields there. They are read now, because the object is gone once
// the done line is out, and each on its own, so a throw is only that field's.
const walkObj = (obj) => {
  const out = {};
  const seen = Object.create(null);
  for (const key of Object.getOwnPropertyNames(obj)) seen[key] = true;
  for (const key of Object.keys(obj)) {
    try {
      out[key] = parseResponse(obj[key]);
    } catch (e) {
      out[key] = __failed(e);
    }
  }
  for (let p = Object.getPrototypeOf(obj); p !== null && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    for (const key of Object.getOwnPropertyNames(p)) {
      if (seen[key] === true) continue;
      seen[key] = true;
      const d = Object.getOwnPropertyDescriptor(p, key);
      if (key === "constructor" || d === undefined || typeof d.get !== "function") continue;
      try {
        out[key] = parseResponse(d.get.call(obj));
      } catch (e) {
        out[key] = __failed(e);
      }
    }
  }
  return out;
};

const __parse = (r) => {
  if (r === undefined) return { dataType: "UNDEFINED", response: "undefined" };
  if (r === null) return { dataType: "NULL", response: "null" };
  const t = typeof r;
  if (t === "string") return { dataType: "STRING", response: r };
  if (t === "number") return __number(r);
  if (t === "boolean") return { dataType: "BOOLEAN", response: r };
  if (t === "bigint") return { dataType: "BIGINT", response: String(r) };
  if (t === "symbol") return { dataType: "SYMBOL", response: String(r) };
  if (t === "function") return { dataType: "FUNCTION", response: { name: __text(__dataProp(r, "name")) || "" } };
  if (r instanceof RegExp) return { dataType: "REGEXP", response: __textOf(r) };
  if (r instanceof Date) {
    let text;
    try { text = r.toLocaleString(); } catch (e) { text = undefined; }
    return { dataType: "DATE", response: typeof text === "string" ? text : __textOf(r) };
  }
  if (r instanceof Error) {
    // This error was not thrown, so its stack says nothing: only its name and message are sent.
    const message = __text(__dataProp(r, "message"));
    return {
      dataType: "ERROR",
      response: { name: __text(__dataProp(r, "name")) || "Error", message: message === undefined ? "" : message }
    };
  }
  if (Array.isArray(r)) {
    return __nest(() => {
      const items = [];
      for (let i = 0; i < r.length; i++) items.push(parseResponse(r[i]));
      return { dataType: "ARRAY", response: items };
    });
  }
  if (__map.is(r)) {
    return __nest(() => {
      const pairs = [];
      __map.each(r, (v, k) => pairs.push([parseResponse(k), parseResponse(v)]));
      return { dataType: "MAP", response: pairs };
    });
  }
  if (__set.is(r)) {
    return __nest(() => {
      const items = [];
      __set.each(r, (v) => items.push(parseResponse(v)));
      return { dataType: "SET", response: items };
    });
  }
  // Its state cannot be read without waiting, so only its kind is sent.
  if (r instanceof __Promise) {
    __promises++;
    return { dataType: "PROMISE", response: "Promise" };
  }
  if (__isDom(r)) {
    const cls = __className(r);
    // No getter may be read on a class prototype.
    if (__isProto(r)) return { dataType: "NATIVE", response: cls };
    if (cls === "Enumerator") return { dataType: "ENUM", response: __enumName(r) };
    // A collection whose parent was removed has no length: it is shown as text, as on
    // ExtendScript.
    if (typeof __dataProp(r, "everyItem") === "function") {
      const n = r.length;
      return typeof n === "number"
        ? { dataType: "COLLECTION", response: cls + " (" + n + ")" }
        : { dataType: "UKN", response: __textOf(r) };
    }
    // An invalid object too.
    return { dataType: "NATIVE", response: cls };
  }
  return __nest(() => {
    const walked = walkObj(r);
    const cls = __className(r);
    if (Object.keys(walked).length === 0 && cls !== "Object") {
      // No fields at all: its class, and its text when that says more than [object Class]
      // (CC3-F15).
      const text = __textOf(r);
      return {
        dataType: "INSTANCE",
        response: text.startsWith("[object") ? { className: cls } : { className: cls, text }
      };
    }
    return cls === "Object"
      ? { dataType: "OBJECT", response: walked }
      : { dataType: "OBJECT", response: walked, className: cls };
  });
};
// A value that cannot be read at all, such as a revoked Proxy, becomes an error in its place
// (CC3-R26).
const parseResponse = (r) => {
  try {
    return __parse(r);
  } catch (e) {
    return __failed(e);
  }
};

const __capture = (level, args) => {
  __send({ t: "log", entry: { level, parts: args.map(parseResponse) } });
};
// Not named console: the script's global may already have one.
const __console = {
  log: (...a) => __capture("log", a),
  info: (...a) => __capture("info", a),
  warn: (...a) => __capture("warn", a),
  error: (...a) => __capture("error", a),
  clear: () => {}
};

// Always empty here: nothing in a UXP context outlives the call, and a $M kept by the
// plugin would run user code in the plugin's own realm.
const $M = {};

// The init script and the command compile as one function body, so the init's top-level
// declarations are the command's too. __cc3InitDone() is called between them: a throw
// before it is the init's. An init that does not compile, clashes with the command or throws only
// warns, and the command then runs alone.
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
// A body that awaits nothing compiles as a plain Function, so that a Promise it returns is shown
// and not awaited. The flag is text, because COM turns a boolean into "FALSE".
const __codeAwaits = __args[7] !== "sync";
const __initAwaits = __args[8] !== "sync";
const __bothAwaits = __codeAwaits || __initAwaits;
const __CodeFn = __codeAwaits ? AsyncFunction : Function;
const __BothFn = __bothAwaits ? AsyncFunction : Function;
const __InitFn = __initAwaits ? AsyncFunction : Function;
// The lines V8 puts before a compiled body.
const __HEAD = 2;
const __PARAMS = ["app", "$M", "console", "sandboxDocument"];
const __MARK = "__cc3InitDone";
// The line endings V8 counts in a stack's line numbers.
const __lineCount = (s) => s.split(/\\r\\n|[\\r\\n\\u2028\\u2029]/).length;
const __warnInit = (what, e, line) => {
  const t = __describeThrown(e);
  __console.warn("Init script " + what + ": " + t.name + ": " + t.message +
    (line > 0 ? " (init script line " + line + ")" : ""));
};

// Compile at the top level only: the stack cleaner knows the command's frames by "eval at
// <anonymous>", which inside a function would be that function's name. Each body is
// tried inside "return ( ... )" first, so that a single expression gives its value.
let __alone = null; // the command alone
let __aloneErr = null; // why the command alone does not compile
let __both = null; // the init, the sentinel and the command, as one body
let __bothErr = null;
let __compileErr = null;
if (__argsDamaged) {
  __compileErr = { name: "Error", message: ${JSON.stringify(ARG_DAMAGED)} };
} else if (__sandbox !== undefined && !__sandbox.isValid) {
  __compileErr = { name: "Error", message: "The sandbox copy is not open" };
} else {
  try {
    __alone = new __CodeFn(...__PARAMS, "return (" + __codeSrc + "\\n);");
  } catch (e) {
    try {
      __alone = new __CodeFn(...__PARAMS, __codeSrc);
    } catch (e2) {
      __aloneErr = e2;
    }
  }
  if (__initSrc) {
    const pre = __initSrc + "\\n" + __MARK + "();\\n";
    try {
      __both = new __BothFn(...__PARAMS, __MARK, pre + "return (" + __codeSrc + "\\n);");
    } catch (e) {
      try {
        __both = new __BothFn(...__PARAMS, __MARK, pre + __codeSrc);
      } catch (e2) {
        __bothErr = e2;
      }
    }
    if (__both === null) {
      // Say why: the init alone does not compile, or the two clash.
      let initErr = null;
      try {
        new __InitFn(...__PARAMS, __initSrc);
      } catch (e) {
        initErr = e;
      }
      if (initErr !== null) __warnInit("failed", initErr);
      else if (__alone !== null) __warnInit("not run, it does not compile together with the command", __bothErr);
    }
  }
  if (__both === null) __compileErr = __aloneErr;
}
const __withInit = __both !== null; // whether what runs first holds the init
const __fn = __withInit ? __both : __alone;
const __offset = __withInit ? __HEAD + __lineCount(__initSrc) + 1 : __HEAD;

// Undo per command: InDesign ignores the undo arguments of the doScript that started
// this script, but a doScript(function) from in here groups what the function does before its
// first await. A throw is carried out of the group and thrown again, because nothing may throw out
// of doScript. If doScript refuses, the command runs ungrouped, and never twice.
let __initDone = false;
const __markInit = () => { __initDone = true; };
const __start = (fn) => {
  const call = () => fn.call($M, __app, $M, __console, __sandbox, __markInit);
  if (!__undoName) return call();
  let __started = null; // { value } or { thrown }, once the grouped function ran
  try {
    __app.doScript(() => {
      try {
        __started = { value: call() };
      } catch (e) {
        __started = { thrown: e };
      }
    }, __id.ScriptLanguage.UXPSCRIPT, [], __id.UndoModes.ENTIRE_SCRIPT, __undoName);
  } catch (e) { /* grouping refused */ }
  if (__started === null) return call();
  if ("thrown" in __started) throw __started.thrown;
  return __started.value;
};
// The value comes back wrapped, because an async function would await a returned Promise
// (CC3-T48). A synchronous throw comes back as { thrown } and not as a rejection: InDesign 22.0
// crashes on a Promise rejected with an Error whose stack has a throwing toString.
const __startBody = async (fn, awaits) => {
  if (awaits) return { value: await __start(fn) };
  let value;
  try {
    value = __start(fn);
  } catch (e) {
    return { thrown: e };
  }
  // Nobody is there to handle its rejection once the done line is out.
  if (value instanceof __Promise) {
    try {
      __then.call(value, undefined, () => {});
    } catch (e) { /* not a real Promise after all */ }
  }
  return { value };
};

const __compileDone = (err) => __finish({
  t: "done", ok: false,
  error: {
    dataType: "ERROR",
    response: {
      name: __text(__dataProp(err, "name")) || "SyntaxError",
      message: __describeThrown(err).message
    }
  }
});

if (!__fn) {
  await __compileDone(__compileErr);
} else {
  let __ranAlone = false;
  let __noAlone = false;
  try {
    let __r;
    try {
      const b = await __startBody(__fn, __withInit ? __bothAwaits : __codeAwaits);
      if ("thrown" in b) throw b.thrown;
      __r = b.value;
    } catch (e) {
      if (!__withInit || __initDone) throw e;
      // Thrown before __cc3InitDone(), so by the init.
      const st = __stackOf(e);
      const c = typeof st === "string" ? __cleanStack(st, __offset, __HEAD) : {};
      __warnInit("failed", e, c.initLine);
      if (__alone === null) {
        __noAlone = true;
      } else {
        __ranAlone = true;
        const b = await __startBody(__alone, __codeAwaits);
        if ("thrown" in b) throw b.thrown;
        __r = b.value;
      }
    }
    if (__noAlone) await __compileDone(__aloneErr);
    else {
      __promises = 0;
      const result = parseResponse(__r);
      await __finish(__promises > 0
        ? { t: "done", ok: true, result, toasts: ["uxp-returned-promise"] }
        : { t: "done", ok: true, result });
    }
  } catch (e) {
    const stack = __stackOf(e);
    const cleaned = typeof stack === "string"
      ? (__ranAlone ? __cleanStack(stack, __HEAD, 0) : __cleanStack(stack, __offset, __withInit ? __HEAD : 0))
      : { line: undefined, stack: undefined };
    const thrown = __describeThrown(e);
    await __finish({
      t: "done", ok: false,
      error: {
        dataType: "ERROR",
        response: {
          name: thrown.name,
          message: thrown.message,
          line: cleaned.line > 0 ? cleaned.line : undefined,
          stack: cleaned.stack
        }
      }
    });
  }
}
`;
