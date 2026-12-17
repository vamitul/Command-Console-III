import { ARG_DAMAGED } from "../script-args";
import { ENGINE_HEAD } from "./engine-head";

/**
 * Shows the object an agent means, and selects it where it can; changes no document.
 * Args: [0] the bridge-file path, [1] the target's specifier. Answers messages.ts's
 * `AgentHighlight` without the zoom, which the host does from UXP.
 */
export const HIGHLIGHT_ENGINE = String.raw`(function (a) {
${ENGINE_HEAD}

  function has(v, name) {
    try { return typeof v[name] === "function"; } catch (e) { return false; }
  }
  // The document an object lies in, or null.
  function documentOf(v) {
    var i, p = v;
    for (i = 0; i < 64; i++) {
      if (classOf(p) === "Document") { return p; }
      try { p = p.parent; } catch (e) { return null; }
      if (!p) { return null; }
      if (classOf(p) === "Application") { return null; }
    }
    return null;
  }
  // The name of the page a page item lies on; null on the pasteboard.
  function pageOfItem(v) {
    try {
      var p = v.parentPage;
      return p && p.isValid ? String(p.name) : null;
    } catch (e) {
      return null;
    }
  }
  // The name of the page text lies on; null when it is overset.
  function pageOfText(v) {
    try {
      var f = v.parentTextFrames;
      return f && f.length > 0 ? pageOfItem(f[0]) : null;
    } catch (e) {
      return null;
    }
  }
  function selectedNow(spec) {
    var s, i;
    try { s = app.selection; } catch (e) { return false; }
    for (i = 0; i < s.length; i++) {
      if (specOf(s[i]) === spec) { return true; }
    }
    return false;
  }
  function isLocked(v) {
    try { if (v.locked === true) { return true; } } catch (e) { /* not lockable */ }
    try { if (v.itemLayer.locked === true) { return true; } } catch (e1) { /* no layer */ }
    return false;
  }
  // Reading app.activeDocument throws when no open document has a window.
  function activeDocument() {
    try { return app.activeDocument; } catch (e) { return null; }
  }
  function windowOf(doc) {
    try { return doc.layoutWindows.length > 0 ? doc.layoutWindows[0] : null; } catch (e) { return null; }
  }

  run("The highlight engine failed", function () {
    var spec;
    spec = decode(a[1]);
    if (spec === null || spec === "") { fail(${JSON.stringify(ARG_DAMAGED)}); return; }

    var obj, c, doc, own, win, kind, selected = false, reason, page = null, data, ip;
    obj = find(spec, "object may have been deleted");
    if (obj === UNRESOLVED) { return; }
    if (!obj || obj.isValid !== true) { fail("Nothing has that specifier: the object may have been deleted"); return; }
    c = classOf(obj);
    doc = documentOf(obj);
    if (doc === null) { fail("A " + (c === "" ? "thing" : c) + " is in no document: there is nothing to show"); return; }
    // Refuse before the view changes, so that the active document and the selection stay as they
    // were.
    if (!((c === "Document") || (c === "Page") || (c === "Spread") || (c === "MasterSpread") || (c === "Story") || (c === "XmlStory") || has(obj, "showText") || has(obj, "select"))) {
      fail("A " + (c === "" ? "thing" : c) + " cannot be selected or shown in the layout");
      return;
    }
    if (((c === "Story") || (c === "XmlStory")) && obj.textContainers.length === 0) { fail("The " + c + " is in no text frame: there is nothing to show"); return; }

    // Nothing can be selected in a document behind the active one. Two references to one
    // document need not be ===, so they are compared by specifier.
    if (windowOf(doc) === null) { fail("The document " + doc.name + " has no window: it is open without one"); return; }
    if (specOf(activeDocument()) !== specOf(doc)) {
      app.activeDocument = doc;
      if (specOf(activeDocument()) !== specOf(doc)) { fail("The document " + doc.name + " could not be brought to the front"); return; }
    }
    own = specOf(obj);
    if (own === null) { own = spec; }

    if (c === "Document") {
      kind = "document";
    } else if (c === "Page") {
      kind = "page";
      win = windowOf(doc);
      if (win === null) { fail("The document " + doc.name + " has no window"); return; }
      win.activePage = obj;
      page = String(obj.name);
    } else if ((c === "Spread") || (c === "MasterSpread")) {
      kind = "spread";
      win = windowOf(doc);
      if (win === null) { fail("The document " + doc.name + " has no window"); return; }
      if (obj.pages.length > 0) {
        win.activePage = obj.pages[0];
        page = String(obj.pages[0].name);
      }
    } else if ((c === "Story") || (c === "XmlStory")) {
      kind = "text";
      ip = obj.insertionPoints[0];
      ip.showText();
      try { selected = app.selection.length > 0; } catch (e5) { selected = false; }
      if (!selected) { reason = "not selectable"; }
      page = pageOfText(ip);
    } else if (has(obj, "showText")) {
      kind = "text";
      // select() would leave the window on the page it shows.
      obj.showText();
      try { selected = app.selection.length > 0; } catch (e2) { selected = false; }
      if (!selected) { reason = "not selectable"; }
      page = pageOfText(obj);
    } else {
      // On a locked item select() selects nothing, and still clears the user's selection.
      kind = "item";
      if (isLocked(obj)) {
        reason = "locked";
      } else {
        obj.select();
        selected = selectedNow(own);
        if (!selected) { reason = "not selectable"; }
      }
      page = pageOfItem(obj);
    }

    data = {
      document: { name: doc.name, specifier: specOf(doc) },
      target: { constructorName: c === "" ? "Object" : c, specifier: own },
      kind: kind,
      selected: selected,
      page: page
    };
    if (reason !== undefined) { data.reason = reason; }
    send(stringify({ t: "done", ok: true, data: data }));
  });
})(arguments);
`;
