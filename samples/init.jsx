// Command Console III: a sample ExtendScript init script.
// It runs before every command, so every command can use the names below.
// On its first start the panel saves it as init.jsx in the data folder. Edit it there in any
// editor, or in Preferences > ExtendScript Init.
//
//   doc    the active document, or null when none is open
//          (when an AI agent runs code in a sandbox, the sandbox copy)
//   sels   the selected items, as an array that is empty when nothing is selected
//   sel    the first selected item, or null when nothing is selected
//   page   the page shown in the front window, or null when that is not a layout window
//
// Enumerations such as LinkStatus.NORMAL are already global in ExtendScript.
// Write this file in ES3: it reaches ExtendScript as it is, without the Babel step.
// oxlint-disable no-unused-vars -- the commands use these names

var doc = null;
if (sandboxDocument) doc = sandboxDocument;
else if (app.documents.length) doc = app.documents[0];
var sels = app.documents.length ? app.selection : [];
var sel = sels.length ? sels[0] : null;
var page =
  app.windows.length && app.activeWindow instanceof LayoutWindow
    ? app.activeWindow.activePage
    : null;
