import { ARG_DAMAGED } from "../script-args";
import { ENGINE_HEAD } from "./engine-head";

/**
 * A document's structure in one read, for an agent; changes nothing. Args:
 * [0] the bridge-file path, [1] the document's specifier ("" for the active document), [2] how many
 * items each list gives at most. Answers messages.ts's `AgentOutline`: its totals and counts cover
 * the whole document, whatever the limit.
 */
export const OUTLINE_ENGINE = String.raw`(function (a) {
${ENGINE_HEAD}

  // For a DOM read that may throw, such as one on a damaged link.
  function read(fn, fallback) {
    try {
      var v = fn();
      return v === undefined ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }
  function nameOf(v) {
    return read(function () { return v && v.isValid ? String(v.name) : null; }, null);
  }
  function round(n) {
    return Math.round(Number(n) * 100) / 100;
  }

  var STYLE_SCAN = 500, EXCERPT = 80;

  // A style's group path, "Running/Sub"; "" for a style at the root.
  function groupOf(st) {
    return read(function () {
      var parts = [], p = st.parent, d = 0;
      while (p && p.isValid && d < 16 && /StyleGroup$/.test(String(p.constructor.name))) {
        parts.unshift(String(p.name));
        p = p.parent;
        d++;
      }
      return parts.join("/");
    }, "");
  }
  function styleList(all, limit) {
    var names = [], groups = [], i;
    for (i = 0; i < all.length && i < limit; i++) {
      names.push(nameOf(all[i]) || "");
      groups.push(groupOf(all[i]));
    }
    return { total: all.length, names: names, groups: groups };
  }
  // One property of every item, read in one call.
  function column(collection, prop) {
    return read(function () {
      if (collection.length === 0) { return []; }
      var v = collection.everyItem()[prop];
      return v instanceof Array ? v : [v];
    }, []);
  }

  // For a long story, a call for each of these paragraphs is cheaper than reading the styles of all
  // of them.
  function firstStyles(paragraphs) {
    var out = [], j;
    for (j = 0; j < STYLE_SCAN; j++) {
      out.push(read(function () { return paragraphs[j].appliedParagraphStyle; }, null));
    }
    return out;
  }

  // A range of characters gives its contents as an array, one item per character. A special
  // character is not a string there, and is left out.
  function excerpt(s, len) {
    var t, out = "", i;
    if (len <= EXCERPT) {
      t = s.contents;
      return typeof t === "string" ? t : "";
    }
    t = s.characters.itemByRange(0, EXCERPT - 1).contents;
    if (typeof t === "string") { return t; }
    if (!(t instanceof Array)) { return ""; }
    for (i = 0; i < t.length; i++) { if (typeof t[i] === "string") { out += t[i]; } }
    return out;
  }

  function outline(doc, limit) {
    var t0 = new Date().getTime(), out = {}, dp = doc.documentPreferences, i, j, n, p, m, s, st, flags, over, styles, seen, names, len, lk, status, byStatus;
    out.document = {
      name: doc.name,
      specifier: specOf(doc),
      path: read(function () { return doc.saved ? String(doc.fullName.fsName) : null; }, null),
      saved: doc.saved,
      modified: doc.modified,
      width: round(dp.pageWidth),
      height: round(dp.pageHeight),
      facingPages: dp.facingPages
    };
    out.limit = limit;

    n = doc.pages.length;
    out.pages = { total: n, items: [] };
    for (i = 0; i < n && i < limit; i++) {
      p = doc.pages[i];
      m = read(function () { return p.appliedMaster; }, null);
      out.pages.items.push({
        name: p.name,
        position: i + 1,
        master: classOf(m) === "MasterSpread" ? nameOf(m) : null,
        items: read(function () { return p.pageItems.length; }, 0)
      });
    }

    n = doc.masterSpreads.length;
    out.masters = { total: n, items: [] };
    for (i = 0; i < n && i < limit; i++) {
      m = doc.masterSpreads[i];
      out.masters.items.push({ name: m.name, pages: m.pages.length });
    }

    n = doc.stories.length;
    out.stories = { total: n, items: [] };
    out.overrides = { paragraphs: 0, stories: 0 };
    for (i = 0; i < n; i++) {
      s = doc.stories[i];
      flags = column(s.paragraphs, "styleOverridden");
      over = 0;
      for (j = 0; j < flags.length; j++) { if (flags[j] === true) { over++; } }
      out.overrides.paragraphs += over;
      if (over > 0) { out.overrides.stories++; }
      if (i >= limit) { continue; }
      len = read(function () { return s.length; }, 0);
      // Never a range of paragraphs: it gives only its first paragraph's style.
      styles = flags.length === 0 ? [] : (flags.length > STYLE_SCAN ? firstStyles(s.paragraphs) : column(s.paragraphs, "appliedParagraphStyle"));
      seen = {};
      names = [];
      for (j = 0; j < styles.length && j < STYLE_SCAN; j++) {
        st = nameOf(styles[j]);
        if (st !== null && !seen.hasOwnProperty("_" + st)) { seen["_" + st] = true; names.push(st); }
      }
      out.stories.items.push({
        specifier: specOf(s),
        characters: len,
        paragraphs: s.paragraphs.length,
        frames: read(function () { return s.textContainers.length; }, 0),
        overset: read(function () { return s.overflows === true; }, false),
        overrides: over,
        styles: names,
        text: read(function () { return excerpt(s, len); }, "")
      });
    }

    out.styles = {
      paragraph: styleList(doc.allParagraphStyles, limit),
      character: styleList(doc.allCharacterStyles, limit),
      object: styleList(doc.allObjectStyles, limit),
      table: styleList(doc.allTableStyles, limit),
      cell: styleList(doc.allCellStyles, limit)
    };

    n = doc.layers.length;
    out.layers = { total: n, items: [] };
    for (i = 0; i < n && i < limit; i++) {
      m = doc.layers[i];
      out.layers.items.push({
        name: m.name,
        visible: m.visible,
        locked: m.locked,
        items: read(function () { return m.pageItems.length; }, 0)
      });
    }

    n = doc.links.length;
    status = column(doc.links, "status");
    byStatus = {};
    for (i = 0; i < status.length; i++) {
      st = textOf(status[i]);
      byStatus[st] = (byStatus.hasOwnProperty(st) ? byStatus[st] : 0) + 1;
    }
    out.links = { total: n, byStatus: byStatus, items: [] };
    for (i = 0; i < n && i < limit; i++) {
      lk = doc.links[i];
      out.links.items.push({
        name: read(function () { return String(lk.name); }, ""),
        status: i < status.length ? textOf(status[i]) : "",
        page: read(function () { return nameOf(lk.parent.parentPage); }, null),
        path: read(function () { return String(lk.filePath); }, "")
      });
    }
    out.ms = new Date().getTime() - t0;
    return out;
  }

  run("The outline engine failed", function () {
    var spec, limit, doc, unit, data;
    spec = decode(a[1]);
    if (spec === null) { fail(${JSON.stringify(ARG_DAMAGED)}); return; }
    limit = whole(a[2], 100);
    if (limit < 1) { limit = 100; }
    if (spec === "") {
      if (app.documents.length === 0) { fail("No document is open"); return; }
      doc = app.activeDocument;
    } else {
      doc = findDocument(spec);
      if (doc === null) { return; }
    }
    unit = app.scriptPreferences.measurementUnit;
    try {
      app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
      data = outline(doc, limit);
    } finally {
      try { app.scriptPreferences.measurementUnit = unit; } catch (e2) { /* best effort */ }
    }
    send(stringify({ t: "done", ok: true, data: data }));
  });
})(arguments);
`;
