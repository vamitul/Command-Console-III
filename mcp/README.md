# @krommatine/cc3-mcp

Lets AI agents run code in Adobe InDesign through the
[Command Console III](https://www.krommatine.eu/) panel, over MCP (the Model Context Protocol).

## Set up

Needs Node 20 or later, InDesign 2025 or later with Command Console III, on Windows or macOS.

1. Add the server to your agent's client. Claude Code:

   ```
   claude mcp add cc3 -- npx -y @krommatine/cc3-mcp
   ```

   Other clients: a stdio server with the command `npx -y @krommatine/cc3-mcp`.

2. In InDesign, show Command Console III, open Preferences › AI agents and turn on
   **Allow agents to run code in InDesign**. It is off by default.

`--indesign 2025` (or `2025,2026`) limits the helper to those InDesign versions.

## Tools

- `run_script({ engine: "extendscript" | "uxp", code, sandbox?, document?, render?, indesign?, timeoutSeconds? })`:
  runs the code in InDesign and returns Command Console III's result: the value or the error, the
  logs and the duration. Each run is one undo step, `Agent: …`, and shows in the panel's console.
  With `sandbox: true` it runs on a hidden copy of the document (`document`, a specifier; absent:
  the active one) instead: saved to a file in the system's temp folder, opened without a window,
  given to the code as `sandboxDocument` (`app.activeDocument` stays the user's document),
  then closed unsaved and deleted. `render: { page?, spread?, size? }` also exports a page of the
  copy after the run, returned as an image first. The answer adds `sandbox`: whether the user's
  document was changed anyway (and undone), whether the copy was cleaned up, the render.
- `outline({ document?, limit?, indesign? })`: a document's pages, parent spreads, stories,
  styles, local-override counts, layers and links in one read, each list cut at `limit`
  (default 100, at most 500) with its total. Nothing in the document changes.
- `get_context({ indesign? })`: the InDesign and CC3 versions, the open documents, the selection
  (each item with a specifier a later script can resolve) and the ruler units.
- `lookup_api({ query, offset?, limit?, indesign? })`: the scripting API from the running
  InDesign's own dictionary, as the panel's Inspector shows it. A class name gives the class and
  its members, one line each; `Class.member` gives that member whole; anything else searches
  (`type:Swatch`, `help:words` too).
- `inspect({ target?, property?, offset?, limit?, indesign? })`: a live object's property values,
  a page at a time, read without changing anything. `target` is a specifier (absent: the
  application); `property` lists a collection's or an array's items instead, each with its
  specifier.
- `render({ document?, page?, spread?, size?, indesign? })`: a page, or its whole spread, as a PNG
  image, with what was rendered. `page` is the position in the document from 1 (absent: the page
  the window shows); `size` is the longer side in pixels (100–4000, default 1200). The panel
  exports to a file in the system's temp folder that the helper reads and deletes. Nothing in the
  document changes.
- `screenshot({ size?, indesign? })`: InDesign's window as the user sees it, dialogs and panels
  included, as a PNG (longer side default 1600), with InDesign's other open windows listed with
  their titles and texts. Taken by the helper, not the panel, so it works while a dialog blocks
  scripts. Windows only for now; it needs no panel when one InDesign is running.
- `get_history({ offset?, limit?, engine?, failed?, by?, indesign? })`: the console's history,
  newest first: who ran each entry (the user or an agent), the engine, the code and its result.
  `failed: true` keeps the runs that failed; `by: "user"` or `"agent"` one side's.
- `highlight({ target, zoom?, indesign? })`: shows the user an object: selects it (text: selects
  it and shows its page; a page or spread: turns to it; a document: brings it to the front) and,
  unless `zoom` is false, fits the window to it. Nothing in the document changes. The answer says
  whether it was selected (a locked item is not) and on which page it lies.
- `wait_for_selection({ timeoutSeconds?, indesign? })`: waits for the user to select something
  (default 120 s, at most 600) and gives the selection as `get_context` does, with its document.
  The panel shows that the agent waits, with a Cancel button; the answer says `timeout` or
  `cancelled` when nothing came. Selections the agent's own runs make never end it.
- `check_extendscript({ code, babel? })`: what in the code fails in ExtendScript, or runs with no
  error and gives the wrong result (regex lookbehind, ExtendScript's own grouping of nested
  ternaries). `babel` says whether the panel's Babel step is on (default true). Nothing runs; no
  panel needed. Every ExtendScript `run_script` answer carries the same warnings when there are
  any.
- `read_guide({ topic? })`: a short guide to scripting InDesign through the panel: `cc3` (how
  the panel runs code; read it first), `extendscript`, `uxp`, `dom`, `text`, `performance`.
  The same text is served as MCP resources, `cc3://guide/<topic>`.

## How it connects

The helper listens on 127.0.0.1 only, and writes its port and a fresh token to a file in
Command Console III's data folder, readable by your user only. The panel reads that file and
connects; the helper accepts only the panel's own origin and that token. The file is removed when
the client ends the session.
