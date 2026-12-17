# Working on Command Console III

How to build, run and test the plugin from source, how its pieces fit together, and the rules the code follows. The [user guide](guide/README.md) says what the panel does.

## Set up

You need Node.js, [pnpm](https://pnpm.io/), InDesign 2026 or later, and Adobe's UXP Developer Tool. The browser tests drive the installed Microsoft Edge; set `CC3_BROWSER_CHANNEL=chrome` to use Chrome instead.

```sh
pnpm install
pnpm build               # panel, agent helper and plugin into dist/
```

Load `dist/manifest.json` in the UXP Developer Tool while InDesign is running, then open **Plug-Ins > Command Console III**.

A build from source has its own plugin id, so it installs beside the release from Exchange. It shares the release's saved data (history, init scripts, agent settings) in `<userData>/Command-Console-III/IDSN/Version <n>`, and its ExtendScript session.

## Day to day

```sh
pnpm dev                 # watch builds for the host and the UI
pnpm -C webview-ui dev   # the UI alone in a browser, against a mock host
pnpm exec vp check       # lint, format and type check (vp check --fix formats)
pnpm test                # every test project
```

Most UI work needs no InDesign: the browser harness (`pnpm -C webview-ui dev`) runs the panel against the mock host in `webview-ui/src/dev/`, with fixtures for results and the Inspector. Take to InDesign only what the harness cannot show.

## Tests

Every test is a Vitest project, run through `vp test`. Tests import from `vite-plus/test`, never from bare `vitest`.

| Project   | What it covers                                      | Where                       |
| --------- | --------------------------------------------------- | --------------------------- |
| `host`    | the plugin host, with InDesign and UXP stubbed      | `src/`, `types/`, `tools/`  |
| `webview` | the React panel's units                             | `webview-ui/src/`           |
| `mcp`     | the agent helper                                    | `mcp/`                      |
| `harness` | the whole panel in a browser, against the mock host | `test/ui/`, `test/harness/` |

`pnpm test:unit` runs the first three, `pnpm test:harness` the last. A known defect that is not fixed yet is an `it.fails(…)` that names its issue; never skip, delete or weaken a test.

## How it fits together

- **The host** (`src/`) runs in InDesign's UXP runtime. `src/main.ts` wires it: `loadComm()` connects the panel and registers the receivers for its messages.
- **The panel** (`webview-ui/`) is a React app in a UXP webview. It cannot touch InDesign: everything goes through the host.
- **The bridge** carries messages between the two (`src/comm-bridge.ts`, `webview-ui/src/utils/comm-bridge.tsx`). Every message is declared in `types/messages.ts`.
- **Running code**: the panel sends the command (ExtendScript commands are transpiled with Babel first, in `webview-ui/src/utils/es-transpile.ts`); the host runs it with `runScript` (`src/console/run-script.ts`) through `app.doScript`, inside a constant engine script from `src/console/preludes/`. The engine serializes the result into an `Envelope` (`types/messages.ts`), which the panel renders as a tree.
- **The Inspector** reads InDesign's scripting dictionary from the running InDesign (`src/inspector/`) and caches it.
- **AI agents** connect through the MCP helper in `mcp/` (published as `@krommatine/cc3-mcp`), which talks to the panel; `src/agents/` holds what the host does for them.

## Rules the code follows

These are the ones that bite: most fail silently, or only in InDesign.

**The protocol**

- A new message between host and panel is declared in `types/messages.ts` first, then received on the side that gets it. The bridge transport itself stays as it is.
- Payloads must be JSON-serializable.
- Extend `loadComm()`; never replace it.
- Every receiver, host and panel, validates its input and lets nothing escape: wrap it once in `guarded` (`types/guards.ts`). Check `.isValid`, `.length` and `typeof` before touching things; try/catch is only the outer net.
- Add a manifest permission only when a feature needs it, with a comment saying why.

**Running code**

- Code that is not the plugin's own (the user's, an agent's) runs only through `runScript`.
- Engine scripts stay constant. Per-call data travels as `doScript` arguments, never spliced into the source.
- Nothing may escape an engine script: every path, compile errors included, writes exactly one done line. An uncaught throw in a UXP script is a modal error box in InDesign.

**ExtendScript source** (Node passing it proves nothing)

- Write it as ES3.
- Parenthesise every ternary nested in a ternary's branch (`a ? b : (c ? d : e)`), every `&&` in an `||`'s right operand (`a || (b && c)`), and every `&` or `^` in a `|` or `^`. ExtendScript groups each left to right: bare, it takes the wrong branch silently or does not compile.
- Check what the engine does in real InDesign before relying on it.

**The panel**

- Components use theme tokens only, no hard-coded colours. A token is defined in all four `[data-theme]` blocks of `webview-ui/src/index.css` (darkest, dark, light, lightest): a token defined once works in one theme only, and nothing warns.
- Never make a Ctrl chord the only way to do something: InDesign takes some (Ctrl+Enter) before the panel sees them.
- The panel shows state, not instructions: no placeholders and no empty-state text.
- History is never dropped silently: the first trim in a panel's lifetime prints a notice.

## Layout

| Folder                    | What it holds                                                               |
| ------------------------- | --------------------------------------------------------------------------- |
| `src/`                    | the plugin host; `console/` runs code, `preludes/` holds the engine scripts |
| `webview-ui/`             | the React panel; `src/dev/` is the browser harness (mock host, fixtures)    |
| `types/`                  | the host-to-panel message protocol and the UXP host typings                 |
| `mcp/`                    | the `@krommatine/cc3-mcp` agent helper                                      |
| `samples/`                | the init scripts a first start writes                                       |
| `docs/guide/`             | the user guide                                                              |
| `test/`                   | the browser test projects; `support/` holds their setup                     |
| `assets/`, `design/icon/` | the plugin's icons and their sources                                        |
