# Command Console III

A developer console for Adobe InDesign. It is a panel inside InDesign where you type code, run it in either of InDesign's script engines (**ExtendScript** or **UXP**), and read the result as an expandable tree. A second view, the **Inspector**, documents InDesign's scripting objects from the InDesign you are running. AI agents (Claude Code and other MCP clients) can work in your document through the same panel, once you allow it.

It rewrites Command Console II as a UXP plugin. Requires **InDesign 2026 or later**, on Windows or macOS.

## Use it

Install it from Adobe Exchange, then read the [user guide](docs/guide/README.md): the Console, the two engines, results and copying, the Inspector, Preferences, AI agents, limitations, troubleshooting and privacy. [`CHANGELOG.md`](CHANGELOG.md) lists what changed in each version.

## Build and load it

You need Node.js and [pnpm](https://pnpm.io/).

```sh
pnpm install
pnpm build           # panel, agent helper and plugin into dist/
```

Load `dist/manifest.json` in Adobe's UXP Developer Tool while InDesign is running, then open **Plug-Ins > Command Console III**.

A build from source has its own plugin id, so it installs beside the release from Exchange. It shares the release's saved data (history, init scripts, agent settings) in `<userData>/Command-Console-III/IDSN/Version <n>`, and its ExtendScript session.

```sh
pnpm dev                 # watch builds for the host and the UI
pnpm -C webview-ui dev   # the UI alone in a browser (mock host)
pnpm exec vp check       # lint, format and type check
pnpm test                # every test project
```

## Layout

- `src/` the plugin host; `webview-ui/` the React panel; `mcp/` the `@krommatine/cc3-mcp` helper
- `types/` the host-to-panel message protocol
- `samples/` the init scripts a first start writes
- `docs/guide/` the user guide
- `test/` the browser test projects

## Contributing

Open an issue first for anything bigger than a small fix. A pull request needs tests that fail without the change, negative cases included, and a clean `vp check` and `pnpm test`. A change a user would notice also edits the user guide and `CHANGELOG.md`.

## Licence

The code is under the [MIT licence](LICENSE). The name Command Console III, the icon, the Krommatine signature and the links to krommatine.eu are not: a fork you distribute replaces them. A build that sends usage data to its own endpoint links its own privacy and notice pages.
