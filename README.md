# Command Console III

A developer console for Adobe InDesign. It is a panel inside InDesign where you type code, run it
in either of InDesign's script engines (**ExtendScript** or **UXP**), and read the result as an
expandable tree. A second view, the **Inspector**, documents InDesign's scripting objects from
the InDesign you are running. AI agents (Claude Code and other MCP clients) can work in your
document through the same panel, once you allow it.

It rewrites Command Console II as a UXP plugin. Requires **InDesign 2025 or later**, on Windows or macOS.

## Use it

Read the [user guide](docs/guide/README.md): install, the Console, the two engines, results and
copying, the Inspector, Preferences, AI agents, limitations, troubleshooting and privacy.
[`docs/RELEASE.md`](docs/RELEASE.md) is the short, always-current list of what a user should
know.

## Build and load it

You need Node.js and [pnpm](https://pnpm.io/).

```sh
pnpm install
pnpm build           # panel, agent helper and plugin into dist/
```

Load `dist/manifest.json` in Adobe's UXP Developer Tool while InDesign is running, then open
**Plug-Ins > Command Console III**.

```sh
pnpm dev                 # watch builds for the host and the UI
pnpm -C webview-ui dev   # the UI alone in a browser (mock host)
pnpm gate                # the full check: lint, tests, build
```

## Layout

- `src/` the plugin host; `webview-ui/` the React panel; `mcp/` the `@krommatine/cc3-mcp` helper
- `types/` the host-to-panel message protocol
- `docs/` the user guide and release material; `docs/archive/` holds older notes, among them [`blueprint.md`](docs/archive/blueprint.md), the architecture note inherited from the starter template this was built from
- `test/` the test projects, including the live-InDesign ones

`CLAUDE.md` is the contributor guide for AI-assisted work.
