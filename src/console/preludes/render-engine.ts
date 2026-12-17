import { ARG_DAMAGED } from "../script-args";
import { ENGINE_HEAD } from "./engine-head";

/**
 * Exports a page or a spread as a PNG, for an agent; changes no document. Args:
 * [0] the bridge-file path, [1] the PNG's path, [2] the document's specifier ("" for the active
 * document), [3] the page's position from 1 (0 for the page the document's window shows), [4]
 * "spread" or "page" (text, because COM turns a boolean into "FALSE"), [5] the image's
 * longer side in pixels. Answers messages.ts's `AgentRender`.
 */
export const RENDER_ENGINE = String.raw`(function (a) {
${ENGINE_HEAD}


  // The page the document's window shows; the first page when it has no window, or shows a master.
  function shownPage(doc) {
    var p;
    try {
      if (doc.layoutWindows.length > 0) {
        p = doc.layoutWindows[0].activePage;
        if (p && p.isValid && classOf(p.parent) === "Spread") { return p; }
      }
    } catch (e) { /* no window to ask */ }
    return doc.pages[0];
  }

  // The export preferences are app-wide and keep what is set, so each one set here is put
  // back.
  var KEYS = ["pageString", "exportingSpread", "exportResolution", "pngQuality", "pngColorSpace",
    "transparentBackground", "antiAlias", "useDocumentBleeds", "simulateOverprint", "exportingHiddenSpread"];
  function saveExport(p) {
    var saved = {}, i;
    try { saved.pngExportRange = p.pngExportRange; } catch (e) { /* unreadable: left as it is */ }
    for (i = 0; i < KEYS.length; i++) {
      try { saved[KEYS[i]] = p[KEYS[i]]; } catch (e1) { /* unreadable: left as it is */ }
    }
    return saved;
  }
  // pageString goes back while the range is EXPORT_RANGE, and the range itself goes back last.
  function restoreExport(p, saved) {
    var i;
    try { p.pngExportRange = PNGExportRangeEnum.EXPORT_RANGE; } catch (e) { /* best effort */ }
    for (i = 0; i < KEYS.length; i++) {
      if (saved.hasOwnProperty(KEYS[i])) {
        try { p[KEYS[i]] = saved[KEYS[i]]; } catch (e1) { /* best effort */ }
      }
    }
    if (saved.hasOwnProperty("pngExportRange")) {
      try { p.pngExportRange = saved.pngExportRange; } catch (e2) { /* best effort */ }
    }
  }

  run("The render engine failed", function () {
    var out, spec, position, spread, size;
    out = decode(a[1]);
    spec = decode(a[2]);
    if (out === null || spec === null) { fail(${JSON.stringify(ARG_DAMAGED)}); return; }
    position = whole(a[3], 0);
    spread = a[4] === "spread";
    size = whole(a[5], 1200);
    if (size < 1) { size = 1200; }

    var doc, count, page, target, pages, bounds, i, b, w, h, longest, ppi, prefs, saved, unit, level, file, names, data;
    if (spec === "") {
      if (app.documents.length === 0) { fail("No document is open"); return; }
      doc = app.activeDocument;
    } else {
      doc = findDocument(spec);
      if (doc === null) { return; }
    }

    count = doc.pages.length;
    if (position === 0) {
      page = shownPage(doc);
    } else if (position > count) {
      fail("The document has " + count + (count === 1 ? " page" : " pages") + "; there is no page " + position);
      return;
    } else {
      page = doc.pages[position - 1];
    }
    target = spread ? page.parent : page;

    // The bounds are read in points, whatever the document's rulers say.
    unit = app.scriptPreferences.measurementUnit;
    // A dialog during the export would block every script.
    level = app.scriptPreferences.userInteractionLevel;
    prefs = app.pngExportPreferences;
    saved = saveExport(prefs);
    try {
      app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
      app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
      pages = spread ? target.pages : [page];
      bounds = null;
      for (i = 0; i < pages.length; i++) {
        b = pages[i].bounds;
        if (bounds === null) {
          bounds = [b[0], b[1], b[2], b[3]];
        } else {
          bounds = [Math.min(bounds[0], b[0]), Math.min(bounds[1], b[1]), Math.max(bounds[2], b[2]), Math.max(bounds[3], b[3])];
        }
      }
      w = bounds[3] - bounds[1];
      h = bounds[2] - bounds[0];
      longest = Math.max(w, h);
      ppi = longest > 0 ? size * 72 / longest : 72;
      ppi = Math.max(1, Math.min(2400, Math.floor(ppi * 100) / 100));

      prefs.pngExportRange = PNGExportRangeEnum.EXPORT_RANGE;
      // By position, never by name.
      prefs.pageString = "+" + (page.documentOffset + 1);
      prefs.exportingSpread = spread;
      prefs.exportResolution = ppi;
      prefs.pngQuality = PNGQualityEnum.HIGH;
      prefs.pngColorSpace = PNGColorSpaceEnum.RGB;
      prefs.transparentBackground = false;
      prefs.antiAlias = true;
      prefs.useDocumentBleeds = false;
      prefs.simulateOverprint = false;
      prefs.exportingHiddenSpread = false;

      file = new File(out);
      doc.exportFile(ExportFormat.PNG_FORMAT, file, false);
    } finally {
      restoreExport(prefs, saved);
      try { app.scriptPreferences.measurementUnit = unit; } catch (e2) { /* best effort */ }
      try { app.scriptPreferences.userInteractionLevel = level; } catch (e4) { /* best effort */ }
    }
    if (!new File(out).exists) { fail("InDesign wrote no image"); return; }

    data = {
      document: { name: doc.name, specifier: specOf(doc) },
      page: { name: page.name, position: page.documentOffset + 1, count: count },
      width: Math.round(w * 100) / 100,
      height: Math.round(h * 100) / 100,
      resolution: ppi
    };
    if (spread) {
      names = [];
      for (i = 0; i < pages.length; i++) { names.push(pages[i].name); }
      data.spread = names;
    }
    send(stringify({ t: "done", ok: true, data: data }));
  });
})(arguments);
`;
