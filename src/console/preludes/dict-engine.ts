import { ARG_DAMAGED } from "../script-args";
import { ENGINE_HEAD } from "./engine-head";

/**
 * Reads the scripting dictionary through `toXML()`, which carries more than reflection does
 * (CC3-F60). Args: [0] the bridge-file path, [1] the mode, [2] the class names, one per
 * line. Modes:
 *
 * - `list`: the class list, the table of contents, and the dictionary's name and time, by which the
 *   host knows whether its cache is current.
 * - `classes`: a `RawClass` (types/dictionary.ts) per named class, or `{ n, err }` for one that
 *   cannot be read.
 *
 * Runs in the main engine, because a persistent one gets slower with every full extraction
 * (G-F185). Other scripts may have patched its prototypes, so read own properties only.
 */
export const DICT_ENGINE = String.raw`(function (a) {
${ENGINE_HEAD}
  function text(v) {
    var t = typeof v;
    if (t === "string") { return v; }
    if (t === "number" || t === "boolean") { return String(v); }
    return "";
  }

  function txt(x) { return x.length() ? String(x.text()) : ""; }
  // An xpath with no match is one empty node, not an empty list.
  function none(x) { return x.length() === 0 || (x.length() === 1 && String(x[0]["@name"]) === ""); }

  function type(dt, out) {
    if (dt.length() === 0) { out.t = "undefined"; return; }
    out.t = txt(dt.type);
    if (dt.array.length()) { out.ar = 1; }
    // <value/> means a default of "", not no default
    if (dt.value.length()) { out.v = txt(dt.value); }
    if (dt.min.length()) { out.mn = txt(dt.min); }
    if (dt.max.length()) { out.mx = txt(dt.max); }
  }
  function members(xml) {
    var out = [], i, j, e, m, ps, arg;
    if (none(xml)) { return out; }
    for (i = 0; i < xml.length(); i++) {
      e = xml[i];
      m = { n: String(e["@name"]), h: txt(e.shortdesc) };
      if (String(e.localName()) === "method") {
        m.k = "method";
        ps = e.xpath("./parameters/parameter");
        if (!none(ps)) {
          m.args = [];
          for (j = 0; j < ps.length(); j++) {
            arg = { n: String(ps[j]["@name"]), h: txt(ps[j].shortdesc) };
            if (String(ps[j]["@optional"]) === "true") { arg.o = 1; }
            type(ps[j].datatype, arg);
            m.args.push(arg);
          }
        }
      } else {
        // the XML has an @rwaccess only when readonly
        m.k = String(e["@rwaccess"]) === "readonly" ? "readonly" : "readwrite";
      }
      type(e.datatype, m);
      out.push(m);
    }
    return out;
  }
  function record(name) {
    var cls = $.dictionary.getClass(name), x, r;
    if (!cls) { return { n: name, err: "not in the dictionary" }; }
    x = cls.toXML();
    r = { n: name, h: txt(x.shortdesc) };
    if (String(x["@enumeration"]) === "true") { r.en = 1; }
    if (String(x["@dynamic"]) === "true") { r.dy = 1; }
    if (x.superclass.length()) { r.sc = txt(x.superclass); }
    r.p = members(x.xpath("./elements[@type=\"instance\"]/property"));
    r.m = members(x.xpath("./elements[@type=\"instance\"]/method"));
    r.sp = members(x.xpath("./elements[@type=\"class\"]/property"));
    r.sm = members(x.xpath("./elements[@type=\"class\"]/method"));
    return r;
  }

  function topic(el) {
    var r = { title: String(el["@navtitle"]) }, els = el.elements(), i, ref = String(el["@href"]).replace(/\/#/g, "");
    if (ref) { r.ref = ref; }
    for (i = 0; i < els.length(); i++) {
      if (String(els[i].localName()) === "topicref") {
        if (!r.topics) { r.topics = []; }
        r.topics.push(topic(els[i]));
      }
    }
    return r;
  }
  function list() {
    var map = $.dictionary.toXML(), els = map.elements(), toc = [], i, names = $.dictionary.getClasses(), classes = [];
    for (i = 0; i < els.length(); i++) {
      if (String(els[i].localName()) === "topicref") { toc.push(topic(els[i])); }
    }
    for (i = 0; i < names.length; i++) { classes.push(String(names[i])); }
    return {
      appName: text(app.name), appVersion: text(app.version),
      domName: String(map["@name"]), domTime: String(map["@time"]),
      classes: classes, toc: toc
    };
  }

  run("The dictionary engine failed", function () {
    var mode, names, data, i, rec;
    mode = decode(a[1]);
    names = decode(a[2]);
    if (mode === null || names === null) { fail(${JSON.stringify(ARG_DAMAGED)}); return; }
    if (!$.dictionary) { fail("This InDesign has no scripting dictionary ($.dictionary)"); return; }
    if (mode === "list") {
      data = list();
    } else if (mode === "classes") {
      data = [];
      names = names === "" ? [] : names.split("\n");
      for (i = 0; i < names.length; i++) {
        try {
          rec = record(names[i]);
        } catch (e1) {
          rec = { n: names[i], err: text(e1 && e1.message) || "unreadable" };
        }
        data.push(rec);
      }
    } else {
      fail("Unknown dictionary mode: " + mode);
      return;
    }
    send(stringify({ t: "done", ok: true, data: data }));
  });
})(arguments);
`;
