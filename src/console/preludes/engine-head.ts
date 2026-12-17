import { ARG_DECODE_FN } from "../script-args";

/**
 * The one string quote, as text that the engine scripts splice in. It escapes everything outside
 * printable ASCII, because ExtendScript's UTF-8 File drops a whole line that holds a lone surrogate
 * or a code point from U+40000 up (CC3-F37). It works by 512-character slices: one replace over a
 * long string can take minutes (CC3-F136).
 */
export const ES_QUOTE = String.raw`var quoteEsc = { "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r", '"': '\\"', "\\": "\\\\" };
  var quoteRx = /[\x00-\x1f"\\\x7f-\uffff]/g;
  function quoteChar(ch) {
    return quoteEsc[ch] || ("\\u" + ("0000" + ch.charCodeAt(0).toString(16)).slice(-4));
  }
  function quote(s) {
    var parts = [], i;
    for (i = 0; i < s.length; i += 512) { parts.push(s.substr(i, 512).replace(quoteRx, quoteChar)); }
    return '"' + parts.join("") + '"';
  }`;

/**
 * The helpers each data engine starts with, as text, so that every script stays constant (CC3-R06)
 * and adds no globals (CC3-T162). They expect the script's arguments as `a`, encoded
 * (script-args.ts), with the bridge-file path first.
 *
 * `run()` turns a throw into the one failing done line (CC3-R07). Otherwise the work must send the
 * done line itself, or call `fail()`.
 */
export const ENGINE_HEAD = String.raw`  ${ES_QUOTE}
  function stringify(v) {
    var parts = [], i, k;
    if (v === undefined || v === null) { return "null"; }
    if (typeof v === "string") { return quote(v); }
    if (typeof v === "number") { return isFinite(v) ? String(v) : "null"; }
    if (typeof v === "boolean") { return String(v); }
    if (v instanceof Array) {
      for (i = 0; i < v.length; i++) { parts.push(stringify(v[i])); }
      return "[" + parts.join(",") + "]";
    }
    for (k in v) {
      if (v.hasOwnProperty(k) && v[k] !== undefined) { parts.push(quote(k) + ":" + stringify(v[k])); }
    }
    return "{" + parts.join(",") + "}";
  }

  var bridge = null;
  function send(line) {
    bridge.open("a");
    bridge.writeln(line);
    bridge.close();
  }
  function fail(message) {
    send(stringify({ t: "done", ok: false, error: { dataType: "ERROR", response: { name: "Error", message: message } } }));
  }

  // Text that cannot throw: a value's own toString may.
  function textOf(v) {
    try { return String(v); } catch (e) { return "[" + typeof v + "]"; }
  }
  function errorText(e) {
    var name = "", message = "";
    try { name = e && typeof e.name === "string" ? e.name : ""; } catch (e1) { /* unreadable */ }
    try { message = e && typeof e.message === "string" ? e.message : textOf(e); } catch (e2) { /* unreadable */ }
    return name ? name + ": " + message : message;
  }
  function classOf(v) {
    try {
      var c = v.constructor;
      return typeof c === "function" && typeof c.name === "string" ? c.name : "";
    } catch (e) {
      return "";
    }
  }
  function specOf(v) {
    try {
      var s = v.toSpecifier();
      return typeof s === "string" && s !== "" ? s : null;
    } catch (e) {
      return null;
    }
  }
  // A whole number from 0 up, or the fallback.
  function whole(n, fallback) {
    n = Number(n);
    return n >= 0 && Math.floor(n) === n ? n : fallback;
  }

  // The object a specifier names, or UNRESOLVED once fail() has said why. resolve() throws for an
  // object that is gone (CC3-F95); the gone argument says what may have happened to it.
  var UNRESOLVED = {};
  function find(spec, gone) {
    var why;
    try {
      return resolve(spec);
    } catch (e) {
      why = errorText(e);
      fail((why.indexOf("ReferenceError") === 0
        ? "Nothing has that specifier: the " + gone + " ("
        : "The specifier does not resolve (") + why + ")");
      return UNRESOLVED;
    }
  }
  // The document a specifier names; null once fail() has said why.
  function findDocument(spec) {
    var doc = find(spec, "document may have been closed"), c;
    if (doc === UNRESOLVED) { return null; }
    c = classOf(doc);
    if (c !== "Document") { fail("The specifier names " + (c === "" ? "something" : "a " + c) + ", not a document"); return null; }
    return doc;
  }

  var decode = typeof unescape === "function"
    ? ${ARG_DECODE_FN}(unescape)
    : function (s) { return typeof s === "string" ? s : ""; };
  function run(failed, work) {
    var path = decode(a[0]);
    // No file is opened without a good path: a damaged one would make a stray file, and new File("")
    // a temp file (CC3-F142). The host reports the missing done line.
    if (path === null || path === "") { return; }
    try {
      bridge = new File(path);
      bridge.encoding = "UTF-8";
      bridge.lineFeed = "Unix";
    } catch (e0) {
      return;
    }
    try {
      work();
    } catch (e) {
      try {
        fail(errorText(e) || failed);
      } catch (e1) {
        /* the bridge itself failed: nowhere left to answer */
      }
    }
  }
`;
