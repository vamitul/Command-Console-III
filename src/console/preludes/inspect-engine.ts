import { ARG_DAMAGED } from "../script-args";
import { ENGINE_HEAD } from "./engine-head";

/**
 * Lists an object's properties, or the items of one of its collections, for an agent; read-only
 * (CC3-T98). Args: [0] the bridge-file path, [1] the target's specifier ("" for the
 * application), [2] the property whose items to list ("" for the target's properties), [3] the
 * offset, [4] the limit. Answers messages.ts's `AgentInspection`.
 *
 * The target is found with `resolve()`, never by evaluating text: an agent's expression
 * could change the document with no console entry and no undo step.
 */
export const INSPECT_ENGINE = String.raw`(function (a) {
${ENGINE_HEAD}


  var TEXT_MAX = 2000;
  function cut(s) {
    return s.length > TEXT_MAX ? s.slice(0, TEXT_MAX) + "... [" + (s.length - TEXT_MAX) + " more characters]" : s;
  }
  function isDomClass(c) {
    try { return c !== "" && !!$.dictionary && !!$.dictionary.getClass(c); } catch (e) { return false; }
  }
  // The same test as testNative in es-prelude.ts.
  function isCollection(v, c) {
    try { return isDomClass(c) && v.hasOwnProperty("everyItem"); } catch (e) { return false; }
  }

  // Array items shown inline, at the first level only.
  var ARRAY_SHOWN = 10;
  function value(v, nested) {
    var c, n, items, i;
    if (v === undefined || v === null) { return null; }
    if (typeof v === "string") { return cut(v); }
    if (typeof v === "boolean") { return v; }
    if (typeof v === "number") {
      if (v !== v) { return "NaN"; }
      return isFinite(v) ? v : (v > 0 ? "Infinity" : "-Infinity");
    }
    if (v instanceof Array) {
      items = [];
      if (!nested) {
        for (i = 0; i < v.length && i < ARRAY_SHOWN; i++) { items.push(value(v[i], true)); }
      }
      return { array: v.length, items: items };
    }
    c = classOf(v);
    if (c === "Enumerator") {
      n = Number(v);
      return { "enum": textOf(v), value: n === n ? n : 0 };
    }
    if (isCollection(v, c)) {
      try { n = v.length; } catch (e1) { n = -1; }
      return { collection: c, length: typeof n === "number" ? n : -1 };
    }
    if (isDomClass(c)) { return { object: c, specifier: specOf(v) }; }
    if ((c === "File" || c === "Folder") && typeof v.fsName === "string") {
      return { text: v.fsName, "class": c };
    }
    return c && c !== "Object" ? { text: cut(textOf(v)), "class": c } : { text: cut(textOf(v)) };
  }
  // Each property is read on its own, so a throw is only that one's.
  function read(obj, key) {
    try {
      return value(obj[key], false);
    } catch (e) {
      return { error: errorText(e) };
    }
  }

  // Left out: the bag of every property, and the reflection itself.
  var SKIP = { properties: true, reflect: true };
  function propertyNames(t) {
    var list = t.reflect.properties, names = [], i, n;
    for (i = 0; i < list.length; i++) {
      n = list[i].name;
      if (typeof n === "string" && n !== "" && n.indexOf("__") !== 0 && !SKIP.hasOwnProperty(n)) { names.push(n); }
    }
    names.sort(function (x, y) {
      var p = x.toLowerCase(), q = y.toLowerCase();
      return p < q ? -1 : (p > q ? 1 : (x < y ? -1 : (x > y ? 1 : 0)));
    });
    return names;
  }


  run("The inspect engine failed", function () {
    var target, property, offset, limit;
    target = decode(a[1]);
    property = decode(a[2]);
    if (target === null || property === null) { fail(${JSON.stringify(ARG_DAMAGED)}); return; }
    offset = whole(a[3], 0);
    limit = whole(a[4], 50);
    if (limit < 1) { limit = 1; }

    var t, data, names, list, total, i, end, out, item, name, got, c;
    if (target === "") {
      t = app;
    } else {
      t = find(target, "object may have been deleted");
      if (t === UNRESOLVED) { return; }
      if (t === undefined || t === null) { fail("Nothing has that specifier"); return; }
      try {
        if (t.isValid === false) { fail("Nothing has that specifier: the object may have been deleted"); return; }
      } catch (e2) {
        // A missing object's isValid may throw instead of answering false.
        fail("Nothing has that specifier: the object may have been deleted (" + errorText(e2) + ")");
        return;
      }
    }
    data = { target: { "class": classOf(t), specifier: target === "" ? null : specOf(t) }, offset: offset };

    if (property === "") {
      names = propertyNames(t);
      out = [];
      end = Math.min(names.length, offset + limit);
      for (i = offset; i < end; i++) { out.push({ name: names[i], value: read(t, names[i]) }); }
      data.kind = "properties";
      data.total = names.length;
      data.properties = out;
    } else {
      try {
        list = t[property];
      } catch (e3) {
        fail("Reading " + property + " threw: " + errorText(e3));
        return;
      }
      c = classOf(list);
      if (list === undefined) { fail(c + " has no property " + property + " here"); return; }
      if (!(list instanceof Array) && !isCollection(list, c)) {
        fail(property + " is neither a collection nor an array: " + stringify(value(list, false)));
        return;
      }
      total = list.length;
      out = [];
      end = Math.min(total, offset + limit);
      for (i = offset; i < end; i++) {
        try {
          got = list[i];
          item = { index: i, value: value(got, true) };
          if (got !== null && typeof got === "object") {
            try {
              name = got.name;
              if (typeof name === "string" && name !== "") { item.name = cut(name); }
            } catch (e4) { /* no name */ }
          }
        } catch (e5) {
          item = { index: i, value: { error: errorText(e5) } };
        }
        out.push(item);
      }
      data.kind = "items";
      data.property = property;
      data.total = total;
      data.items = out;
    }
    send(stringify({ t: "done", ok: true, data: data }));
  });
})(arguments);
`;
