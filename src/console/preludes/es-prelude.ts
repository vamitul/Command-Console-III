import { ARG_DAMAGED, ARG_DECODE_FN, ARG_NO_DECODER } from "../script-args";
import { ES_POLYFILLS_FN } from "./es-polyfills";
import { ES_QUOTE } from "./engine-head";

/**
 * Bump it with every change to ES_ENGINE: an engine built by another version is rebuilt (CC3-T163).
 * A unit test pins it to the script's hash.
 */
export const ES_ENGINE_VERSION = 3;

/**
 * The ExtendScript console engine. Args (CC3-R06), strings encoded (script-args.ts): [0] the
 * bridge-file path, [1] the init script, [2] the code, [3] the reset flag, [4] the undo name (not
 * read: doScript groups an ExtendScript command itself), [5] the nesting depth (CC3-T05), [6] the
 * last line of Babel's helpers in the code (CC3-T26), [7] the sandbox copy's id (CC3-T102).
 *
 * It has its own persistent engine, which keeps it out of InDesign's main one. Between commands
 * `$.global` holds the serializer (`__CC3`) and the user's session memory (`$M`). The reset flag
 * clears both, but leaves the polyfills.
 *
 * The init script and the code are `eval`ed in one function, so the code sees the init's `var`s.
 * Every run that has a bridge file ends in exactly one done line, or the host would wait for ever
 * (CC3-R07).
 */
export const ES_ENGINE = `//@targetengine 'command-console-iii'

// What the installer added on the engine's first run, before any user code, so that
// the serializer can mark it (CC3-D19). Like the patches, it outlives :reset (CC3-F07).
var __cc3Added = ${ES_POLYFILLS_FN}({
  Array: Array, String: String, Object: Object, Function: Function,
  Date: Date, Number: Number, Math: Math, global: $.global
});
if (!($.global.__cc3Polyfills instanceof Array)) {
  $.global.__cc3Polyfills = __cc3Added instanceof Array ? __cc3Added : [];
}

// The native unescape, kept on the first run, before a command can overwrite it
// (CC3-T32). Every later command's arguments are decoded with it.
if (typeof $.global.__cc3Unescape !== "function" && typeof unescape === "function") {
  $.global.__cc3Unescape = unescape;
}

if (arguments[3] === true || arguments[3] === 'true') {
  $.global.__CC3 = null;
  $.global.$M = null;
}

// The engine lives as long as InDesign (CC3-F07), so it may hold the serializer of
// another version of the plugin (CC3-T163).
if (!$.global.__CC3 || $.global.__CC3.version !== ${ES_ENGINE_VERSION}) {
  (function () {
    var C = {};
    C.version = ${ES_ENGINE_VERSION};
    C.maxLevel = 4;
    C.nested = 0;
    C.bridge = null;

    ${ES_QUOTE}
    C.stringify = function (v) {
      if (v === undefined || v === null) { return "null"; }
      switch (typeof v) {
      case "string": return quote(v);
      case "number": return isFinite(v) ? String(v) : "null";
      case "boolean": return String(v);
      case "object":
        var parts = [], i, k;
        if (v instanceof Array) {
          for (i = 0; i < v.length; i++) { parts.push(C.stringify(v[i])); }
          return "[" + parts.join(",") + "]";
        }
        for (k in v) {
          if (v.hasOwnProperty(k) && v[k] !== undefined) {
            parts.push(quote(k) + ":" + C.stringify(v[k]));
          }
        }
        return "{" + parts.join(",") + "}";
      }
      return "null";
    };

    // The user's frames of $.stack, which holds the engine's own too; undefined when
    // there are none.
    C.cleanStack = function (stack) {
      var lines = String(stack).split("\\n");
      var out = [], i, ln;
      var internal = /^(__cc3Exec|parseResponse|walkObj|testNative|getEnum|buildEnumMap|sendLog|send|stringify|quote|quoteChar|cleanStack|eval)\\(/;
      for (i = 0; i < lines.length; i++) {
        ln = lines[i];
        if (!ln) { continue; }
        if (internal.test(ln)) { continue; }
        if (ln.charAt(0) === "[") { continue; } // "[script]" / engine frame
        // This script's own frame: it holds the arguments, the whole command among
        // them (CC3-F125).
        if (ln.indexOf("anonymous([Array:") === 0) { continue; }
        out.push(ln);
      }
      return out.length ? out.join("\\n") : undefined;
    };

    // An error's line counts from the top of the script that threw (CC3-F26), so it is
    // the user's only when the source is this command's code. Babel's helpers are at the
    // top of that code: a line up to helperEnd may be theirs (CC3-F40).
    C.codeSrc = null;
    C.helperEnd = 0;
    C.userLine = function (e) {
      if (e === null || e === undefined || e.source !== C.codeSrc) { return undefined; }
      return typeof e.line === "number" && e.line > 0 && e.line > C.helperEnd ? e.line : undefined;
    };

    // Only primitives become text: an object's own toString may throw (CC3-F30).
    C.text = function (v) {
      var t = typeof v;
      if (t === "string") { return v; }
      if (t === "number" || t === "boolean") { return String(v); }
      return undefined;
    };
    C.describeThrown = function (e) {
      var t = typeof e, message, ctor;
      if (e === null || (t !== "object" && t !== "function")) {
        return { name: "Error", message: String(e) };
      }
      message = C.text(e.message);
      ctor = e.constructor;
      return {
        name: C.text(e.name) || "Error",
        message: message !== undefined
          ? message
          : "[object " + ((typeof ctor === "function" && C.text(ctor.name)) || "Object") + "]"
      };
    };

    // Log lines go out in batches, because opening the file for each one is slow
    // (CC3-F134). The host cannot read them sooner: doScript blocks it.
    C.pending = [];
    C.pendingSize = 0;
    C.flush = function () {
      var lines = C.pending, i;
      if (!lines.length) { return; }
      C.pending = [];
      C.pendingSize = 0;
      C.bridge.open('a');
      for (i = 0; i < lines.length; i++) { C.bridge.writeln(lines[i]); }
      C.bridge.close();
    };
    // For the done line, which must come after every log line.
    C.send = function (line) {
      C.flush();
      C.bridge.open('a');
      C.bridge.writeln(line);
      C.bridge.close();
    };
    C.sendLog = function (level, args) {
      var parts = [], i, line;
      for (i = 0; i < args.length; i++) { parts.push(C.parseResponse(args[i])); }
      line = C.stringify({ t: "log", entry: { level: level, parts: parts } });
      C.pending.push(line);
      C.pendingSize += line.length;
      if (C.pending.length >= 500 || C.pendingSize >= 1048576) { C.flush(); }
    };

    // Built on the first enum only: reading every class's XML takes seconds.
    C.enumMap = null;
    C.buildEnumMap = function () {
      if (!$.dictionary) { return {}; }
      var map = {}, classes = $.dictionary.getClasses(),
        classdef, classname, property, key, val, properties, i, cnt;
      while (classes.length) {
        classname = classes.shift();
        classdef = $.dictionary.getClass(classname).toXML();
        if (classdef["@enumeration"] == "true") {
          properties = classdef.elements.property;
          for (i = 0, cnt = properties.length(); i < cnt; i++) {
            // Never child(i): a one-item XMLList stands for its item, so child(0) would be
            // the item's first child (CC3-F73).
            property = properties[i];
            key = String(property["@name"]);
            val = Number(property.datatype.value);
            map[key + val] = !map.hasOwnProperty(key + val)
              ? classname + "." + key
              : map[key + val] + "| " + classname + "." + key;
          }
        }
      }
      return map;
    };
    C.getEnum = function (r) {
      if (!C.enumMap) { C.enumMap = C.buildEnumMap(); }
      return C.enumMap[r.toString() + r.valueOf()] ||
        "[UnknownEnum]." + r.toString();
    };

    C.testNative = function (r) {
      if (!$.dictionary) { return null; }
      if ($.dictionary.getClass(r.constructor.name)) {
        if (r.hasOwnProperty("everyItem")) {
          return {
            dataType: "COLLECTION",
            response: r.constructor.name + " (" + r.length + ")"
          };
        }
        return { dataType: "NATIVE", response: r.constructor.name };
      }
      return null;
    };

    // One level down, under the depth guard (CC3-T05).
    C.nest = function (build) {
      var ret;
      C.nested++;
      try {
        ret = C.nested > C.maxLevel ? { dataType: "NTD", response: "NESTING TOO DEEP" } : build();
      } finally {
        C.nested--;
      }
      return ret;
    };

    // NaN and the infinities go by name: C.stringify would make them null (CC3-F45).
    C.number = function (n) {
      if (n !== n) { return { dataType: "NUMBER", response: "NaN" }; }
      if (!isFinite(n)) { return { dataType: "NUMBER", response: n > 0 ? "Infinity" : "-Infinity" }; }
      return { dataType: "NUMBER", response: n };
    };

    // Never throws, though a value's own toString may (CC3-F30).
    C.textOf = function (v) {
      try {
        return String(v);
      } catch (e) {
        return "[" + typeof v + "]";
      }
    };
    // What a field shows when reading it threw.
    C.failed = function (e) {
      var t = C.describeThrown(e);
      return { dataType: "UKN", response: t.name + ": " + t.message };
    };
    // Each property is read on its own, so a throw is only that field's.
    C.read = function (obj, key) {
      try {
        return { v: obj[key] };
      } catch (e) {
        return { e: C.failed(e) };
      }
    };
    // A property's text, or "" when it has none.
    C.readText = function (obj, key) {
      var got = C.read(obj, key);
      return got.e ? "" : (C.text(got.v) || "");
    };
    C.className = function (r) {
      var ctor = C.read(r, "constructor").v;
      return (typeof ctor === "function" && C.text(C.read(ctor, "name").v)) || "";
    };

    C.isPolyfill = function (v) {
      var list = $.global.__cc3Polyfills, i;
      if (!(list instanceof Array)) { return false; }
      for (i = 0; i < list.length; i++) {
        if (list[i] === v) { return true; }
      }
      return false;
    };

    // The polyfill's Map and Set keep their items in _k and _v (es-polyfills.ts).
    C.isShim = function (r, name) {
      return r.constructor === $.global[name] && r._v instanceof Array &&
        (name !== "Map" || r._k instanceof Array);
    };

    // An instance with no fields to show: its class, and its text when that says more
    // than [object Class].
    C.instance = function (r, cls) {
      var text = C.textOf(r);
      var out = { className: cls };
      if (text.indexOf("[object") !== 0) { out.text = text; }
      return { dataType: "INSTANCE", response: out };
    };

    // What parseResponse has no case for: a DOM object, an object with fields (of a
    // user's class, for one), an instance without any, or text.
    C.other = function (r) {
      var k, cls;
      var dom = C.testNative(r);
      if (dom) { return dom; }
      cls = C.className(r);
      if (typeof r === "object") {
        for (k in r) {
          if (r.hasOwnProperty(k)) {
            return C.nest(function () {
              var ret = { dataType: "OBJECT", response: C.walkObj(r) };
              if (cls && cls !== "Object") { ret.className = cls; }
              return ret;
            });
          }
        }
      }
      if (cls && cls !== "Object") { return C.instance(r, cls); }
      return { dataType: "UKN", response: C.textOf(r) };
    };

    // A File or Folder by its path, or by its URI when fsName cannot be read.
    C.entry = function (r, dataType, cls) {
      var path = C.readText(r, "fsName");
      if (!path) {
        path = C.textOf(r);
        if (path.indexOf("[object") === 0) { path = ""; }
      }
      return path ? { dataType: dataType, response: path } : C.instance(r, cls);
    };

    // Reflection (CC3-F46). A member that is absent, null or "" is left out.
    C.member = function (out, obj, key) {
      var got = C.read(obj, key);
      if (got.e) { out[key] = got.e; return; }
      if (got.v === undefined || got.v === null || got.v === "") { return; }
      out[key] = C.parseResponse(got.v);
    };
    // withArgs is for a method in a class's own list: an argument has arguments too,
    // without end (CC3-F46).
    C.infoList = function (out, obj, key, withArgs) {
      var got = C.read(obj, key), items = [], i;
      if (got.e) { out[key] = got.e; return; }
      if (!(got.v instanceof Array)) { return; }
      for (i = 0; i < got.v.length; i++) {
        try {
          items.push(C.info(got.v[i], withArgs));
        } catch (e) {
          items.push(C.failed(e));
        }
      }
      out[key] = { dataType: "ARRAY", response: items };
    };
    C.INFO_FIELDS = ["defaultValue", "description", "help", "isCollection", "min", "max",
      "parent", "sampleCode", "sampleFile"];
    C.info = function (r, withArgs) {
      var members = {}, i;
      var type = C.readText(r, "type");
      if (withArgs && type === "method") { C.infoList(members, r, "arguments", false); }
      for (i = 0; i < C.INFO_FIELDS.length; i++) { C.member(members, r, C.INFO_FIELDS[i]); }
      return {
        dataType: "REFLINFO",
        response: {
          name: C.readText(r, "name"),
          type: type,
          dataType: C.readText(r, "dataType"),
          members: members
        }
      };
    };
    C.REFLECTION_TEXT = ["description", "help", "sampleCode", "sampleFile"];
    C.REFLECTION_LISTS = ["properties", "methods", "staticProperties", "staticMethods"];
    // The whole reflection counts as one level under the depth guard: its own depth is
    // fixed (CC3-F46).
    C.reflection = function (r) {
      return C.nest(function () {
        var members = {}, i;
        for (i = 0; i < C.REFLECTION_TEXT.length; i++) { C.member(members, r, C.REFLECTION_TEXT[i]); }
        for (i = 0; i < C.REFLECTION_LISTS.length; i++) {
          C.infoList(members, r, C.REFLECTION_LISTS[i], true);
        }
        return { dataType: "REFLECTION", response: { name: C.readText(r, "name"), members: members } };
      });
    };
    C.isReflection = function (r) {
      return typeof C.read(r, "find").v === "function" && C.read(r, "properties").v instanceof Array;
    };

    C.walkObj = function (obj) {
      var r = {}, i;
      for (i in obj) {
        if (obj.hasOwnProperty(i)) {
          try {
            r[i] = C.parseResponse(obj[i]);
          } catch (e) {
            r[i] = C.failed(e);
          }
        }
      }
      return r;
    };

    C.parseResponse = function (r) {
      if (r === undefined) { return { dataType: "UNDEFINED", response: "undefined" }; }
      if (r === null) { return { dataType: "NULL", response: "null" }; }
      try {
        // An E4X value's .constructor is a child query, not a function (CC3-F45).
        if (typeof r === "xml") { return { dataType: "XML", response: C.textOf(r.toXMLString()) }; }
        switch (r.constructor.name) {
        case "String": return { dataType: "STRING", response: String(r) };
        case "Number": return C.number(Number(r));
        case "Boolean": return { dataType: "BOOLEAN", response: !!r };
        case "RegExp": return { dataType: "REGEXP", response: C.textOf(r) };
        case "Array":
          return C.nest(function () {
            var items = [], i;
            for (i = 0; i < r.length; i++) { items.push(C.parseResponse(r[i])); }
            return { dataType: "ARRAY", response: items };
          });
        case "Object":
          return C.nest(function () {
            var ret = { dataType: "OBJECT", response: C.walkObj(r) };
            if (C.isPolyfill(r)) { ret.polyfill = true; }
            return ret;
          });
        case "Map":
          if (!C.isShim(r, "Map")) { return C.other(r); }
          return C.nest(function () {
            var pairs = [], i;
            for (i = 0; i < r._k.length; i++) {
              pairs.push([C.parseResponse(r._k[i]), C.parseResponse(r._v[i])]);
            }
            return { dataType: "MAP", response: pairs, polyfill: true };
          });
        case "Set":
          if (!C.isShim(r, "Set")) { return C.other(r); }
          return C.nest(function () {
            var items = [], i;
            for (i = 0; i < r._v.length; i++) { items.push(C.parseResponse(r._v[i])); }
            return { dataType: "SET", response: items, polyfill: true };
          });
        case "File":
          if (typeof File !== "function" || !(r instanceof File)) { return C.other(r); }
          return C.entry(r, "FILE", "File");
        case "Folder":
          if (typeof Folder !== "function" || !(r instanceof Folder)) { return C.other(r); }
          return C.entry(r, "FOLDER", "Folder");
        case "UnitValue":
          if (typeof UnitValue !== "function" || !(r instanceof UnitValue)) { return C.other(r); }
          return { dataType: "UNITVALUE", response: C.textOf(r) };
        case "Reflection":
          return C.isReflection(r) ? C.reflection(r) : C.other(r);
        case "ReflectionInfo":
          if (typeof C.read(r, "type").v !== "string") { return C.other(r); }
          return C.nest(function () { return C.info(r, true); });
        case "Function":
          return C.isPolyfill(r)
            ? { dataType: "FUNCTION", response: { name: C.textOf(r.name) }, polyfill: true }
            : { dataType: "FUNCTION", response: { name: C.textOf(r.name) } };
        case "Date":
          return { dataType: "DATE", response: C.textOf(r.toLocaleString()) };
        case "Enumerator":
          return { dataType: "ENUM", response: C.getEnum(r) };
        case "Error":
          // This error was not thrown, so $.stack would be the serializer's own: no
          // stack is sent.
          return {
            dataType: "ERROR",
            response: {
              name: C.text(r.name) || "Error",
              message: C.textOf(r.message),
              line: C.userLine(r)
            }
          };
        default:
          return C.other(r);
        }
      } catch (e) {
        return { dataType: "UKN", response: C.textOf(r) };
      }
    };

    $.global.__CC3 = C;
  })();
}
if (!$.global.$M) { $.global.$M = {}; }

$.global.__cc3Exec = function (__bridgePath, __initSrc, __codeSrc, __maxDepth, __helperEndLine, __argError, __sandboxId) {
  var __cc3 = $.global.__CC3;
  // Set on every call, because __CC3 outlives it (CC3-F07). Anything but a whole number
  // from 1 to 20 is the default.
  var __depth = (typeof __maxDepth === "number" || typeof __maxDepth === "string") &&
    __maxDepth !== "" ? Number(__maxDepth) : NaN;
  __cc3.maxLevel = (__depth >= 1 && __depth <= 20 && Math.floor(__depth) === __depth) ? __depth : 4;
  __cc3.nested = 0;
  // Anything but a line number of the code means no helpers (CC3-T26).
  var __helperEnd = (typeof __helperEndLine === "number" || typeof __helperEndLine === "string") &&
    __helperEndLine !== "" ? Number(__helperEndLine) : NaN;
  __cc3.helperEnd = (typeof __codeSrc === "string" && isFinite(__helperEnd) && __helperEnd >= 1 &&
    Math.floor(__helperEnd) === __helperEnd && __helperEnd <= __codeSrc.split("\\n").length)
    ? __helperEnd : 0;
  __cc3.codeSrc = __codeSrc;
  // An earlier command may have left lines it could not write.
  __cc3.pending = [];
  __cc3.pendingSize = 0;
  __cc3.bridge = new File(__bridgePath);
  __cc3.bridge.encoding = 'UTF-8';
  __cc3.bridge.lineFeed = 'Unix';
  // An argument that did not decode (null): the command does not run (CC3-T32).
  if (__argError || __initSrc === null || __codeSrc === null) {
    __cc3.send(__cc3.stringify({
      t: "done", ok: false,
      error: { dataType: "ERROR", response: { name: "Error", message: __argError || ${JSON.stringify(ARG_DAMAGED)} } }
    }));
    return;
  }

  // The sandbox copy (CC3-T102) is never the active document (CC3-F104), so the code
  // gets it by name.
  var __sid = (typeof __sandboxId === "number" || typeof __sandboxId === "string") &&
    __sandboxId !== "" ? Number(__sandboxId) : 0;
  /* eslint-disable-next-line no-unused-vars */
  var sandboxDocument = undefined;
  if (__sid > 0 && Math.floor(__sid) === __sid) {
    sandboxDocument = app.documents.itemByID(__sid);
    if (!sandboxDocument.isValid) {
      __cc3.send(__cc3.stringify({
        t: "done", ok: false,
        error: { dataType: "ERROR", response: { name: "Error", message: "The sandbox copy is not open" } }
      }));
      return;
    }
  }

  /* eslint-disable-next-line no-unused-vars */
  var $M = $.global.$M;
  /* eslint-disable-next-line no-unused-vars */
  var console = {
    log: function () { __cc3.sendLog("log", Array.prototype.slice.call(arguments)); },
    info: function () { __cc3.sendLog("info", Array.prototype.slice.call(arguments)); },
    warn: function () { __cc3.sendLog("warn", Array.prototype.slice.call(arguments)); },
    error: function () { __cc3.sendLog("error", Array.prototype.slice.call(arguments)); }
  };
  $.write = $.writeln = function () {
    var data = [], i;
    for (i = 0; i < arguments.length; i++) { data.push(String(arguments[i])); }
    __cc3.sendLog("log", [data.join("")]);
  };

  if (__initSrc) {
    try {
      eval(__initSrc);
    } catch (__e1) {
      var __t1 = __cc3.describeThrown(__e1);
      __cc3.sendLog("warn", ["Init script failed: " + __t1.name + ": " + __t1.message]);
    }
  }
  var __done = { t: "done", ok: true };
  try {
    __done.result = __cc3.parseResponse(eval(__codeSrc));
  } catch (__e2) {
    var __t2 = __cc3.describeThrown(__e2);
    __done.ok = false;
    __done.error = {
      dataType: "ERROR",
      response: {
        name: __t2.name,
        message: __t2.message,
        line: __cc3.userLine(__e2),
        stack: __cc3.cleanStack($.stack)
      }
    };
  }
  __cc3.send(__cc3.stringify(__done));
};

(function (a) {
  var un = typeof $.global.__cc3Unescape === "function"
    ? $.global.__cc3Unescape
    : (typeof unescape === "function" ? unescape : null);
  var decode, path;
  if (un === null) {
    // Nothing can be decoded. The path is used as it came, so that the error can be sent.
    $.global.__cc3Exec(a[0], null, null, a[5], a[6], ${JSON.stringify(ARG_NO_DECODER)}, a[7]);
    return;
  }
  decode = ${ARG_DECODE_FN}(un);
  path = decode(a[0]);
  // No file is opened without a good path: a damaged one would make a stray file, and
  // new File("") a temp file (CC3-F142). The host reports the missing done line.
  if (path === null || path === "") { return; }
  $.global.__cc3Exec(path, decode(a[1]), decode(a[2]), a[5], a[6], undefined, a[7]);
})(arguments);
`;
