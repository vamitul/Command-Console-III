/**
 * The ES5+ library methods that ExtendScript lacks, as Babel changes only the syntax. The function
 * takes a bag of constructors and the global object (the tests pass fakes), adds only what is
 * missing, and returns what it added, for the engine to mark as polyfills (CC3-D19). It runs before
 * every command.
 *
 * ES3 has no Object.defineProperty, so the patches are enumerable: a user's `for..in` over an array
 * sees them.
 */
export const ES_POLYFILLS_FN = String.raw`(function (g) {
  var A = g.Array, S = g.String, O = g.Object, F = g.Function,
    D = g.Date, N = g.Number, M = g.Math;
  var AP = A.prototype, SP = S.prototype;
  var slice = [].slice;
  var hasOwn = function (obj, k) {
    return Object.prototype.hasOwnProperty.call(obj, k);
  };
  /* ExtendScript names every constructed Error subclass "Error" (CC3-F19):
     only an assigned name sticks. */
  var raise = function (Ctor, name, msg) {
    var e = new Ctor(msg);
    e.name = name;
    throw e;
  };
  /* want() says whether obj[k] is missing, and records it as one this run adds
     (CC3-T163). Number.parseInt and parseFloat do not use it: they are the native
     functions, not polyfills. */
  var slots = [];
  var want = function (obj, k) {
    if (obj[k]) { return false; }
    slots.push([obj, k]);
    return true;
  };

  /* ---- Array iteration ---- */
  if (want(AP, "forEach")) { AP.forEach = function (fn, ctx) {
    for (var i = 0; i < this.length; i++) { if (i in this) { fn.call(ctx, this[i], i, this); } }
  }; }
  if (want(AP, "map")) { AP.map = function (fn, ctx) {
    var out = [], i;
    for (i = 0; i < this.length; i++) { if (i in this) { out[i] = fn.call(ctx, this[i], i, this); } }
    out.length = this.length;
    return out;
  }; }
  if (want(AP, "filter")) { AP.filter = function (fn, ctx) {
    var out = [], i;
    for (i = 0; i < this.length; i++) {
      if (i in this && fn.call(ctx, this[i], i, this)) { out.push(this[i]); }
    }
    return out;
  }; }
  if (want(AP, "some")) { AP.some = function (fn, ctx) {
    for (var i = 0; i < this.length; i++) {
      if (i in this && fn.call(ctx, this[i], i, this)) { return true; }
    }
    return false;
  }; }
  if (want(AP, "every")) { AP.every = function (fn, ctx) {
    for (var i = 0; i < this.length; i++) {
      if (i in this && !fn.call(ctx, this[i], i, this)) { return false; }
    }
    return true;
  }; }
  if (want(AP, "reduce")) { AP.reduce = function (fn, init) {
    var acc, i, has = arguments.length > 1;
    if (has) { acc = init; }
    for (i = 0; i < this.length; i++) {
      if (!(i in this)) { continue; }
      if (has) { acc = fn(acc, this[i], i, this); } else { acc = this[i]; has = true; }
    }
    if (!has) { raise(TypeError, "TypeError", "Reduce of empty array with no initial value"); }
    return acc;
  }; }
  if (want(AP, "reduceRight")) { AP.reduceRight = function (fn, init) {
    var acc, i, has = arguments.length > 1;
    if (has) { acc = init; }
    for (i = this.length - 1; i >= 0; i--) {
      if (!(i in this)) { continue; }
      if (has) { acc = fn(acc, this[i], i, this); } else { acc = this[i]; has = true; }
    }
    if (!has) { raise(TypeError, "TypeError", "Reduce of empty array with no initial value"); }
    return acc;
  }; }

  /* ---- Array search ---- */
  if (want(AP, "indexOf")) { AP.indexOf = function (v, from) {
    var i = from || 0;
    if (i < 0) { i = this.length + i; if (i < 0) { i = 0; } }
    for (; i < this.length; i++) { if (i in this && this[i] === v) { return i; } }
    return -1;
  }; }
  if (want(AP, "lastIndexOf")) { AP.lastIndexOf = function (v, from) {
    var i = from === undefined ? this.length - 1 : from;
    if (i < 0) { i = this.length + i; }
    if (i >= this.length) { i = this.length - 1; }
    for (; i >= 0; i--) { if (i in this && this[i] === v) { return i; } }
    return -1;
  }; }
  if (want(AP, "find")) { AP.find = function (fn, ctx) {
    for (var i = 0; i < this.length; i++) {
      if (fn.call(ctx, this[i], i, this)) { return this[i]; }
    }
    return undefined;
  }; }
  if (want(AP, "findIndex")) { AP.findIndex = function (fn, ctx) {
    for (var i = 0; i < this.length; i++) {
      if (fn.call(ctx, this[i], i, this)) { return i; }
    }
    return -1;
  }; }
  if (want(AP, "includes")) { AP.includes = function (v) {
    for (var i = 0; i < this.length; i++) {
      var x = this[i];
      if (x === v || (x !== x && v !== v)) { return true; }
    }
    return false;
  }; }

  /* ---- Array (ES2015+) ---- */
  if (want(AP, "flat")) { AP.flat = function (depth) {
    depth = depth === undefined ? 1 : depth;
    var out = [], i, v;
    for (i = 0; i < this.length; i++) {
      v = this[i];
      if (depth > 0 && A.isArray(v)) { out = out.concat(AP.flat.call(v, depth - 1)); }
      else { out.push(v); }
    }
    return out;
  }; }
  if (want(AP, "flatMap")) { AP.flatMap = function (fn, ctx) {
    return AP.flat.call(AP.map.call(this, fn, ctx), 1);
  }; }
  if (want(AP, "at")) { AP.at = function (n) {
    n = M.trunc(n || 0);
    if (n < 0) { n += this.length; }
    if (n < 0 || n >= this.length) { return undefined; }
    return this[n];
  }; }
  if (want(AP, "fill")) { AP.fill = function (v, start, end) {
    var len = this.length;
    /* The parentheses matter: ExtendScript groups a chained ternary left to
       right (CC3-R09). */
    var i = start === undefined ? 0 : (start < 0 ? len + start : start);
    var e = end === undefined ? len : (end < 0 ? len + end : end);
    if (i < 0) { i = 0; }
    if (e > len) { e = len; }
    for (; i < e; i++) { this[i] = v; }
    return this;
  }; }
  if (want(AP, "findLast")) { AP.findLast = function (fn, ctx) {
    for (var i = this.length - 1; i >= 0; i--) {
      if (fn.call(ctx, this[i], i, this)) { return this[i]; }
    }
    return undefined;
  }; }
  if (want(AP, "findLastIndex")) { AP.findLastIndex = function (fn, ctx) {
    for (var i = this.length - 1; i >= 0; i--) {
      if (fn.call(ctx, this[i], i, this)) { return i; }
    }
    return -1;
  }; }

  /* ---- Array statics ---- */
  if (want(A, "isArray")) { A.isArray = function (v) {
    return v instanceof A || Object.prototype.toString.call(v) === "[object Array]";
  }; }
  if (want(A, "from")) { A.from = function (src, fn, ctx) {
    /* ES3 has no iterables, so a Map or Set gives its list, and no [i] on a
       string, hence charAt. */
    var out = [], i, v, list = src;
    var isStr = typeof src === "string";
    if (!isStr && src && typeof src.length !== "number") {
      if (typeof src.get === "function" && typeof src.entries === "function") {
        list = src.entries();
      } else if (typeof src.values === "function") {
        list = src.values();
      }
    }
    var len = isStr ? src.length : (list ? list.length >>> 0 : 0);
    for (i = 0; i < len; i++) {
      v = isStr ? src.charAt(i) : list[i];
      out[i] = fn ? fn.call(ctx, v, i) : v;
    }
    return out;
  }; }

  /* ---- Object statics ---- */
  if (want(O, "keys")) { O.keys = function (obj) {
    var out = [], k;
    for (k in obj) { if (hasOwn(obj, k)) { out.push(k); } }
    return out;
  }; }
  if (want(O, "values")) { O.values = function (obj) {
    var out = [], k;
    for (k in obj) { if (hasOwn(obj, k)) { out.push(obj[k]); } }
    return out;
  }; }
  if (want(O, "entries")) { O.entries = function (obj) {
    var out = [], k;
    for (k in obj) { if (hasOwn(obj, k)) { out.push([k, obj[k]]); } }
    return out;
  }; }
  if (want(O, "assign")) { O.assign = function (target) {
    for (var a = 1; a < arguments.length; a++) {
      var src = arguments[a];
      if (src === null || src === undefined) { continue; }
      for (var k in src) { if (hasOwn(src, k)) { target[k] = src[k]; } }
    }
    return target;
  }; }
  if (want(O, "fromEntries")) { O.fromEntries = function (pairs) {
    if (pairs && !A.isArray(pairs) && typeof pairs.entries === "function") {
      pairs = pairs.entries();
    }
    var out = {}, i;
    for (i = 0; i < pairs.length; i++) { out[pairs[i][0]] = pairs[i][1]; }
    return out;
  }; }
  /* Sets plain values, which is all that Babel's class and spread helpers need.
     ES3 has no accessors, so a getter or a setter must fail loudly. */
  if (want(O, "defineProperty")) { O.defineProperty = function (obj, key, desc) {
    if (desc === null || (typeof desc !== "object" && typeof desc !== "function")) {
      raise(TypeError, "TypeError", "Object.defineProperty: property description must be an object");
    }
    if (desc.get || desc.set) {
      raise(TypeError, "TypeError",
        "Object.defineProperty: accessor properties are not supported in ExtendScript (ES3)");
    }
    /* Without "value" only the attributes change, so an existing value must stay:
       Babel does this to every class's prototype (CC3-F28). */
    if ("value" in desc) {
      obj[key] = desc.value;
    } else if (!hasOwn(obj, key)) {
      obj[key] = undefined;
    }
    return obj;
  }; }
  if (want(O, "defineProperties")) { O.defineProperties = function (obj, props) {
    for (var k in props) { if (hasOwn(props, k)) { O.defineProperty(obj, k, props[k]); } }
    return obj;
  }; }
  if (want(O, "getOwnPropertyDescriptor")) { O.getOwnPropertyDescriptor = function (obj, key) {
    return hasOwn(obj, key)
      ? { value: obj[key], writable: true, enumerable: true, configurable: true }
      : undefined;
  }; }
  if (want(O, "getPrototypeOf")) { O.getPrototypeOf = function (obj) {
    return obj.__proto__ !== undefined
      ? obj.__proto__
      : (obj.constructor ? obj.constructor.prototype : null);
  }; }
  if (want(O, "getOwnPropertyNames")) { O.getOwnPropertyNames = O.keys; }
  /* ES3 cannot lock an object. These do nothing, so that code that freezes runs. */
  if (want(O, "freeze")) { O.freeze = function (obj) { return obj; }; }
  if (want(O, "isFrozen")) { O.isFrozen = function () { return false; }; }
  if (want(O, "seal")) { O.seal = function (obj) { return obj; }; }
  if (want(O, "isSealed")) { O.isSealed = function () { return false; }; }
  if (want(O, "preventExtensions")) { O.preventExtensions = function (obj) { return obj; }; }
  if (want(O, "isExtensible")) { O.isExtensible = function () { return true; }; }
  if (want(O, "create")) { O.create = function (proto, props) {
    function T() {}
    T.prototype = proto;
    var obj = new T();
    /* Plain values only, as in defineProperty. */
    if (props) { for (var k in props) { if (hasOwn(props, k)) { obj[k] = props[k].value; } } }
    return obj;
  }; }

  /* ---- Function ---- */
  if (want(F.prototype, "bind")) { F.prototype.bind = function (ctx) {
    var fn = this, pre = slice.call(arguments, 1);
    return function () {
      return fn.apply(ctx, pre.concat(slice.call(arguments)));
    };
  }; }

  /* ---- String ---- */
  if (want(SP, "trim")) { SP.trim = function () {
    return ("" + this).replace(/^\s+|\s+$/g, "");
  }; }
  if (want(SP, "includes")) { SP.includes = function (s, pos) {
    return ("" + this).indexOf(s, pos || 0) !== -1;
  }; }
  if (want(SP, "startsWith")) { SP.startsWith = function (s, pos) {
    var str = "" + this;
    return str.substr(pos || 0, ("" + s).length) === "" + s;
  }; }
  if (want(SP, "endsWith")) { SP.endsWith = function (s, end) {
    var str = "" + this;
    s = "" + s;
    if (end === undefined || end > str.length) { end = str.length; }
    var start = end - s.length;
    if (start < 0) { return false; }
    return str.substr(start, s.length) === s;
  }; }
  if (want(SP, "repeat")) { SP.repeat = function (n) {
    var out = "", str = "" + this;
    n = n || 0;
    if (n < 0) { raise(RangeError, "RangeError", "repeat count must be non-negative"); }
    while (n > 0) { out += str; n--; }
    return out;
  }; }
  if (want(SP, "padStart")) { SP.padStart = function (len, pad) {
    var str = "" + this;
    pad = pad === undefined ? " " : "" + pad;
    if (!pad || str.length >= len) { return str; }
    var fill = "";
    while (fill.length + str.length < len) { fill += pad; }
    return fill.substr(0, len - str.length) + str;
  }; }
  if (want(SP, "padEnd")) { SP.padEnd = function (len, pad) {
    var str = "" + this;
    pad = pad === undefined ? " " : "" + pad;
    if (!pad || str.length >= len) { return str; }
    var fill = "";
    while (fill.length + str.length < len) { fill += pad; }
    return str + fill.substr(0, len - str.length);
  }; }

  if (want(SP, "replaceAll")) { SP.replaceAll = function (s, r) {
    var str = "" + this;
    /* By spec a RegExp here must be /g, and replace then does the same. */
    if (s instanceof RegExp) { return str.replace(s, r); }
    s = "" + s;
    if (!s) { return str; }
    var out = "", i = 0, hit;
    while ((hit = str.indexOf(s, i)) !== -1) {
      out += str.substring(i, hit) + (typeof r === "function" ? r(s, hit, str) : "" + r);
      i = hit + s.length;
    }
    return out + str.substring(i);
  }; }
  if (want(SP, "trimStart")) { SP.trimStart = function () {
    return ("" + this).replace(/^\s+/, "");
  }; }
  if (want(SP, "trimEnd")) { SP.trimEnd = function () {
    return ("" + this).replace(/\s+$/, "");
  }; }
  if (want(SP, "at")) { SP.at = function (n) {
    var str = "" + this;
    n = M.trunc(n || 0);
    if (n < 0) { n += str.length; }
    if (n < 0 || n >= str.length) { return undefined; }
    return str.charAt(n);
  }; }

  /* ---- Map / Set (arrays, so every lookup is O(n)) ----
     ES3 has no iterators: keys(), values() and entries() return arrays, which
     Babel's for..of accepts. Do not add a Symbol: Babel's helpers work without one. */
  if (want(g.global, "Map")) { g.global.Map = (function () {
    function indexOfKey(m, k) {
      for (var i = 0; i < m._k.length; i++) {
        var x = m._k[i];
        if (x === k || (x !== x && k !== k)) { return i; }
      }
      return -1;
    }
    function Map(entries) {
      this._k = [];
      this._v = [];
      this.size = 0;
      if (entries) {
        for (var i = 0; i < entries.length; i++) { this.set(entries[i][0], entries[i][1]); }
      }
    }
    Map.prototype.set = function (k, v) {
      var i = indexOfKey(this, k);
      if (i < 0) { this._k.push(k); this._v.push(v); this.size = this._k.length; }
      else { this._v[i] = v; }
      return this;
    };
    Map.prototype.get = function (k) {
      var i = indexOfKey(this, k);
      return i < 0 ? undefined : this._v[i];
    };
    Map.prototype.has = function (k) { return indexOfKey(this, k) >= 0; };
    /* Quoted, because delete is a reserved word in ES3. */
    Map.prototype["delete"] = function (k) {
      var i = indexOfKey(this, k);
      if (i < 0) { return false; }
      this._k.splice(i, 1);
      this._v.splice(i, 1);
      this.size = this._k.length;
      return true;
    };
    Map.prototype.clear = function () { this._k = []; this._v = []; this.size = 0; };
    Map.prototype.forEach = function (fn, ctx) {
      for (var i = 0; i < this._k.length; i++) { fn.call(ctx, this._v[i], this._k[i], this); }
    };
    Map.prototype.keys = function () { return this._k.slice(0); };
    Map.prototype.values = function () { return this._v.slice(0); };
    Map.prototype.entries = function () {
      var out = [], i;
      for (i = 0; i < this._k.length; i++) { out.push([this._k[i], this._v[i]]); }
      return out;
    };
    return Map;
  })(); }
  if (want(g.global, "Set")) { g.global.Set = (function () {
    function indexOfValue(s, v) {
      for (var i = 0; i < s._v.length; i++) {
        var x = s._v[i];
        if (x === v || (x !== x && v !== v)) { return i; }
      }
      return -1;
    }
    function Set(values) {
      this._v = [];
      this.size = 0;
      if (values) { for (var i = 0; i < values.length; i++) { this.add(values[i]); } }
    }
    Set.prototype.add = function (v) {
      if (indexOfValue(this, v) < 0) { this._v.push(v); this.size = this._v.length; }
      return this;
    };
    Set.prototype.has = function (v) { return indexOfValue(this, v) >= 0; };
    Set.prototype["delete"] = function (v) {
      var i = indexOfValue(this, v);
      if (i < 0) { return false; }
      this._v.splice(i, 1);
      this.size = this._v.length;
      return true;
    };
    Set.prototype.clear = function () { this._v = []; this.size = 0; };
    Set.prototype.forEach = function (fn, ctx) {
      for (var i = 0; i < this._v.length; i++) { fn.call(ctx, this._v[i], this._v[i], this); }
    };
    Set.prototype.values = function () { return this._v.slice(0); };
    Set.prototype.keys = Set.prototype.values;
    Set.prototype.entries = function () {
      var out = [], i;
      for (i = 0; i < this._v.length; i++) { out.push([this._v[i], this._v[i]]); }
      return out;
    };
    return Set;
  })(); }
  /* Babel's private class fields need WeakMap. These are not weak: they keep
     their keys alive. */
  if (want(g.global, "WeakMap")) { g.global.WeakMap = g.global.Map; }
  if (want(g.global, "WeakSet")) { g.global.WeakSet = g.global.Set; }

  /* ---- Date ---- */
  if (want(D, "now")) { D.now = function () { return +new D(); }; }
  if (want(D.prototype, "toISOString")) { D.prototype.toISOString = function () {
    function p(n, w) {
      var s = "" + n;
      while (s.length < w) { s = "0" + s; }
      return s;
    }
    return this.getUTCFullYear() +
      "-" + p(this.getUTCMonth() + 1, 2) + "-" + p(this.getUTCDate(), 2) +
      "T" + p(this.getUTCHours(), 2) + ":" + p(this.getUTCMinutes(), 2) +
      ":" + p(this.getUTCSeconds(), 2) + "." + p(this.getUTCMilliseconds(), 3) + "Z";
  }; }
  if (want(D.prototype, "toJSON")) { D.prototype.toJSON = function () { return this.toISOString(); }; }

  /* ---- Number / Math ---- */
  if (want(N, "isNaN")) { N.isNaN = function (v) { return typeof v === "number" && v !== v; }; }
  if (want(N, "isFinite")) { N.isFinite = function (v) { return typeof v === "number" && isFinite(v); }; }
  if (want(N, "isInteger")) { N.isInteger = function (v) {
    return typeof v === "number" && isFinite(v) && v % 1 === 0;
  }; }
  if (!N.parseInt) { N.parseInt = parseInt; }
  if (!N.parseFloat) { N.parseFloat = parseFloat; }
  if (N.MAX_SAFE_INTEGER === undefined) { N.MAX_SAFE_INTEGER = 9007199254740991; }
  if (N.MIN_SAFE_INTEGER === undefined) { N.MIN_SAFE_INTEGER = -9007199254740991; }
  if (N.EPSILON === undefined) { N.EPSILON = 2.220446049250313e-16; }
  if (want(N, "isSafeInteger")) { N.isSafeInteger = function (v) {
    return N.isInteger(v) && v >= N.MIN_SAFE_INTEGER && v <= N.MAX_SAFE_INTEGER;
  }; }
  if (want(M, "trunc")) { M.trunc = function (v) { v = +v; return v - v % 1; }; }
  if (want(M, "sign")) { M.sign = function (v) { v = +v; return v > 0 ? 1 : (v < 0 ? -1 : v); }; }
  if (want(M, "cbrt")) { M.cbrt = function (v) {
    v = +v;
    var y = M.pow(v < 0 ? -v : v, 1 / 3);
    return v < 0 ? -y : y;
  }; }
  if (want(M, "log2")) { M.log2 = function (v) { return M.log(v) / M.LN2; }; }
  if (want(M, "log10")) { M.log10 = function (v) { return M.log(v) / M.LN10; }; }
  if (want(M, "hypot")) { M.hypot = function () {
    var s = 0, i;
    for (i = 0; i < arguments.length; i++) { s += arguments[i] * arguments[i]; }
    return M.sqrt(s);
  }; }

  /* ---- JSON (user-facing; the engine's protocol stringifier is separate) ---- */
  var J = g.global.JSON;
  if (want(g.global, "JSON")) { J = g.global.JSON = {}; }
  if (want(J, "stringify")) { J.stringify = (function () {
    function quote(s) {
      var out = '"', i, ch, code;
      for (i = 0; i < s.length; i++) {
        ch = s.charAt(i);
        code = s.charCodeAt(i);
        if (ch === '"' || ch === "\\") { out += "\\" + ch; }
        else if (ch === "\n") { out += "\\n"; }
        else if (ch === "\r") { out += "\\r"; }
        else if (ch === "\t") { out += "\\t"; }
        else if (ch === "\b") { out += "\\b"; }
        else if (ch === "\f") { out += "\\f"; }
        else if (code < 32) { out += "\\u" + ("0000" + code.toString(16)).slice(-4); }
        else { out += ch; }
      }
      return out + '"';
    }
    function str(key, holder, fn, gap, indent) {
      var v = holder[key], t, i, k, parts, inner, deeper;
      if (v && typeof v.toJSON === "function") { v = v.toJSON(); }
      if (fn) { v = fn.call(holder, key, v); }
      if (v === null) { return "null"; }
      t = typeof v;
      if (t === "number") { return isFinite(v) ? "" + v : "null"; }
      if (t === "boolean") { return "" + v; }
      if (t === "string") { return quote(v); }
      if (t === "undefined" || t === "function") { return undefined; }
      deeper = indent + gap;
      if (A.isArray(v)) {
        parts = [];
        for (i = 0; i < v.length; i++) {
          inner = str(i, v, fn, gap, deeper);
          parts.push(inner === undefined ? "null" : inner);
        }
        if (!parts.length) { return "[]"; }
        return gap
          ? "[\n" + deeper + parts.join(",\n" + deeper) + "\n" + indent + "]"
          : "[" + parts.join(",") + "]";
      }
      parts = [];
      for (k in v) {
        if (hasOwn(v, k)) {
          inner = str(k, v, fn, gap, deeper);
          if (inner !== undefined) { parts.push(quote(k) + (gap ? ": " : ":") + inner); }
        }
      }
      if (!parts.length) { return "{}"; }
      return gap
        ? "{\n" + deeper + parts.join(",\n" + deeper) + "\n" + indent + "}"
        : "{" + parts.join(",") + "}";
    }
    return function (value, replacer, space) {
      var gap = "", i;
      if (typeof space === "number") { for (i = 0; i < space; i++) { gap += " "; } }
      else if (typeof space === "string") { gap = space; }
      return str("", { "": value }, typeof replacer === "function" ? replacer : null, gap, "");
    };
  })(); }
  if (want(J, "parse")) { J.parse = function (text) {
    /* json2's guard before the eval: with the values masked, only structure may remain. */
    text = "" + text;
    if (/^[\],:{}\s]*$/.test(
      text.replace(/\\(?:["\\\/bfnrt]|u[0-9a-fA-F]{4})/g, "@")
        .replace(/"[^"\\\n\r]*"|true|false|null|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g, "]")
        .replace(/(?:^|:|,)(?:\s*\[)+/g, "")
    )) {
      return eval("(" + text + ")");
    }
    raise(SyntaxError, "SyntaxError", "JSON.parse: invalid JSON");
  }; }

  var added = [], s, v;
  for (s = 0; s < slots.length; s++) {
    v = slots[s][0][slots[s][1]];
    if (v !== null && (typeof v === "function" || typeof v === "object")) { added.push(v); }
  }
  return added;
})`;
