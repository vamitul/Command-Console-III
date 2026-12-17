# AI agents

Claude Code and other AI assistants that speak MCP (the Model Context Protocol) can work in
InDesign through the panel: run code, read your document's structure, look up the scripting API,
and see pages as images. A small helper program links the assistant to the panel.

## Setting it up

You need [Node.js](https://nodejs.org/) 20 or later. The helper is the npm package
[`@krommatine/cc3-mcp`](https://www.npmjs.com/package/@krommatine/cc3-mcp); you do not install it
yourself: your assistant starts it with `npx`, which fetches it the first time and keeps it up to
date.

1. Add the helper to your assistant, once. In Claude Code, run in a terminal:

   ```
   claude mcp add cc3 -- npx -y @krommatine/cc3-mcp
   ```

   In other assistants (Claude Desktop, Cursor, VS Code and others), add an MCP server of the
   **stdio** kind with the command `npx` and the arguments `-y @krommatine/cc3-mcp`. In a JSON
   settings file that is:

   ```json
   { "mcpServers": { "cc3": { "command": "npx", "args": ["-y", "@krommatine/cc3-mcp"] } } }
   ```

2. In InDesign, show the panel and turn on Preferences > **AI agents** > **Allow agents to run
   code in InDesign**. It is off by default; while off, the panel refuses every agent.
3. Start (or restart) your assistant and ask it to do something in InDesign. The panel links to
   the helper by itself, and the status bar shows the assistant's name while it is linked.

With more than one InDesign installed, add `--indesign 2026` (or `2026,2027`) after
`@krommatine/cc3-mcp` to limit the helper to those versions. The helper's version is the
panel's; `npx` fetches the newest unless you name one (`@krommatine/cc3-mcp@1.0.0`).

## What the assistant can do

| Tool                 | Does                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------- |
| `run_script`         | Runs ExtendScript or UXP code and returns the value or error, with the logs                       |
| `outline`            | A document's structure in one read: pages, stories, styles, layers, links                         |
| `get_context`        | Versions, open documents, the selection and ruler units                                           |
| `lookup_api`         | Looks up the scripting API in your InDesign's own dictionary                                      |
| `inspect`            | Reads a live object's property values                                                             |
| `render`             | A page or spread as an image                                                                      |
| `screenshot`         | InDesign's window as you see it, dialogs included. Windows only; a Mac version is being discussed |
| `get_history`        | Reads your console history                                                                        |
| `highlight`          | Selects an object and zooms to it, so you see what the assistant means                            |
| `wait_for_selection` | Waits for you to select something; the panel shows **Cancel**                                     |
| `check_extendscript` | Lists what would fail or misbehave in ExtendScript                                                |

Only `run_script` changes anything; the rest read.

## What you see

- Every run of the assistant shows in the console, marked `agent`, and is **one undo step**
  named `Agent: <first line>`.
- Its runs and yours take turns.

## Trying on a copy

With a **sandbox** run, the assistant tries its code on a hidden copy of your document, looks at
the result, and throws the copy away: your document, its undo history and its saved state stay as
they were. In the sandboxed code the copy is `sandboxDocument`; `app.activeDocument` is still your
document. In the console such a run is marked `agent · sandbox`. A new document you never saved
may show as modified afterwards; nothing in it changed.

## Safety

The helper talks only to your own computer, and only to the panel. **Allow agents** is your
switch: off, nothing gets through.

## Limits

- InDesign must be open, with the panel shown at least once since it started.
- A run the assistant stops waiting for keeps going in InDesign; its result shows in the console.
