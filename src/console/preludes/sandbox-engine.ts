import { ARG_DAMAGED } from "../script-args";
import { ENGINE_HEAD } from "./engine-head";

/**
 * The two ends of an agent's sandbox run. "open" saves a copy of the user's document to
 * the helper's temp path and opens it without a window. The console engines then run the code, with
 * the copy as `sandboxDocument`. "close" takes back the step the run left in the user's document, if
 * any, then closes the copy unsaved and deletes it.
 *
 * Args: [0] the bridge-file path, [1] "open" or "close", [2] the copy's path. For "open":
 * [3] the document's specifier ("" for the active document). For "close": [3] the id of the user's
 * document, [4] the copy's id (0 when unknown), [5] the length of the user's document's undo history
 * before the run, [6] its newest undo step's name then, [7] the run's undo name.
 */
export const SANDBOX_ENGINE = String.raw`(function (a) {
${ENGINE_HEAD}

  // undoHistory has the newest step first.
  function topStep(doc) {
    var h = doc.undoHistory;
    return h.length > 0 ? String(h[0]) : "";
  }
  // Windows paths: the slashes and the case may differ.
  function samePath(f, path) {
    try {
      return String(f.fsName).replace(/\\/g, "/").toLowerCase() === String(new File(path).fsName).replace(/\\/g, "/").toLowerCase();
    } catch (e) {
      return false;
    }
  }
  function byId(id) {
    var d;
    if (id <= 0) { return null; }
    d = app.documents.itemByID(id);
    return d.isValid ? d : null;
  }
  // The copy by its id, else the open document saved at its path.
  function findCopy(id, path) {
    var d = byId(id), i, f;
    if (d !== null) { return d; }
    for (i = 0; i < app.documents.length; i++) {
      d = app.documents[i];
      f = null;
      try { f = d.saved ? d.fullName : null; } catch (e) { f = null; }
      if (f !== null && samePath(f, path)) { return d; }
    }
    return null;
  }
  // A copy an earlier run left open. Only a script opens a document without a window, so
  // a user's document never matches. A copy whose path cannot be read matches by its name.
  var LEFTOVER = /^cc3-sandbox-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.indd$/i;
  function isLeftover(d, folder, keepId) {
    var f = null;
    if (!d.isValid || d.id === keepId) { return false; }
    if (typeof d.name !== "string" || !LEFTOVER.test(d.name)) { return false; }
    if (d.layoutWindows.length !== 0) { return false; }
    try { f = d.saved ? d.fullName : null; } catch (e) { f = null; }
    return f === null || f.parent === null || samePath(f.parent, folder);
  }
  // Closes the leftovers unsaved, except the document about to be copied, and says how many. The
  // helper deletes their files.
  function closeLeftovers(path, keepId) {
    var parent = new File(path).parent, folder, i, d, closed = 0;
    if (parent === null) { return 0; }
    folder = String(parent.fsName);
    for (i = app.documents.length - 1; i >= 0; i--) {
      d = app.documents[i];
      if (isLeftover(d, folder, keepId)) {
        try {
          d.close(SaveOptions.NO);
          closed++;
        } catch (e) {
          /* it stays open, and the run goes on */
        }
      }
    }
    return closed;
  }
  function removeFile(path) {
    var f = new File(path);
    if (f.exists) { f.remove(); }
    return !new File(path).exists;
  }

  function open(path, spec) {
    var doc, why, file, copy, level, wasModified, leftovers = 0;
    if (spec === "") {
      // Before reading app.activeDocument, which throws when only leftovers are open.
      leftovers = closeLeftovers(path, 0);
      if (app.documents.length === 0) { fail("No document is open"); return; }
      doc = app.activeDocument;
    } else {
      doc = findDocument(spec);
      if (doc === null) { return; }
      leftovers = closeLeftovers(path, doc.id);
    }
    file = new File(path);
    // Read first: saveACopy marks a never-saved, unchanged document modified.
    wasModified = doc.modified;
    if (file.exists) { fail("The sandbox file exists already: " + path); return; }
    level = app.scriptPreferences.userInteractionLevel;
    try {
      // Opening a copy with a missing link or font would ask about it.
      app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
      doc.saveACopy(file);
      copy = app.open(file, false);
    } catch (e3) {
      why = errorText(e3);
      try { if (copy && copy.isValid) { copy.close(SaveOptions.NO); } } catch (e4) { /* reported below */ }
      try { removeFile(path); } catch (e5) { /* the helper deletes it too */ }
      fail("The copy could not be made: " + why);
      return;
    } finally {
      try { app.scriptPreferences.userInteractionLevel = level; } catch (e2) { /* best effort */ }
    }
    if (!copy || !copy.isValid || classOf(copy) !== "Document") {
      removeFile(path);
      fail("InDesign did not open the copy");
      return;
    }
    send(stringify({ t: "done", ok: true, data: {
      document: { name: doc.name, specifier: specOf(doc), id: doc.id, modified: wasModified },
      copy: { id: copy.id, name: copy.name },
      undo: { count: doc.undoHistory.length, top: topStep(doc) },
      leftovers: leftovers
    } }));
  }

  function close(path, originalId, copyId, count, top, undoName) {
    var orig = byId(originalId), copy, original, now, nowTop, copyClosed = false, deleted = false, problem = "";
    original = { changed: false, undone: false, closed: orig === null, modified: null };
    if (orig !== null) {
      now = orig.undoHistory.length;
      nowTop = topStep(orig);
      original.changed = now !== count || nowTop !== top;
      // Undo only when the run left exactly one step, its own. Anything else is reported.
      if (original.changed && now === count + 1 && nowTop === undoName) {
        try {
          orig.undo();
          original.undone = orig.undoHistory.length === count && topStep(orig) === top;
        } catch (e1) {
          problem = "the undo failed: " + errorText(e1);
        }
      }
      original.modified = orig.modified;
    }
    copy = findCopy(copyId, path);
    try {
      if (copy !== null) { copy.close(SaveOptions.NO); }
      copyClosed = copy === null || !copy.isValid;
    } catch (e2) {
      problem = (problem ? problem + "; " : "") + "the copy did not close: " + errorText(e2);
    }
    try {
      deleted = removeFile(path);
    } catch (e3) {
      problem = (problem ? problem + "; " : "") + "the copy's file was not deleted: " + errorText(e3);
    }
    send(stringify({ t: "done", ok: true, data: { original: original, copyClosed: copyClosed, deleted: deleted, problem: problem === "" ? undefined : problem } }));
  }

  run("The sandbox engine failed", function () {
    var mode, copyPath, spec, top, undoName;
    mode = decode(a[1]);
    copyPath = decode(a[2]);
    if (mode === null || copyPath === null) { fail(${JSON.stringify(ARG_DAMAGED)}); return; }
    if (!/\.indd$/i.test(copyPath)) { fail("The sandbox path is not an .indd file"); return; }
    if (mode === "open") {
      spec = decode(a[3]);
      if (spec === null) { fail(${JSON.stringify(ARG_DAMAGED)}); return; }
      open(copyPath, spec);
    } else if (mode === "close") {
      top = decode(a[6]);
      undoName = decode(a[7]);
      if (top === null || undoName === null || whole(a[3], -1) < 0 || whole(a[4], -1) < 0 || whole(a[5], -1) < 0) { fail(${JSON.stringify(ARG_DAMAGED)}); return; }
      close(copyPath, whole(a[3], -1), whole(a[4], -1), whole(a[5], -1), top, undoName);
    } else {
      fail("Unknown sandbox step: " + mode);
    }
  });
})(arguments);
`;
