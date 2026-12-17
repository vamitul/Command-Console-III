# Command Console III

![Command Console III in InDesign: a command in the Console and its result as a tree](docs/images/console.png)

A developer console for Adobe InDesign. It is a panel inside InDesign where you type code, run it in either of InDesign's JavaScript engines (**ExtendScript** or **UXP**), and read the result as an expandable tree. A second view, the **Inspector**, documents InDesign's scripting objects from the InDesign you are running. AI agents (Claude Code and other MCP clients) can work in your document through the same panel, once you allow it.

It rewrites Command Console II as a UXP plugin. Requires **InDesign 2025 or later**, on Windows or macOS.

## What it does

- Runs ExtendScript or UXP code in InDesign, with Babel and polyfills so most modern JavaScript works in ExtendScript too.
- Shows each result as a tree you can open, search and copy: DOM objects, collections, enumerations, errors.
- The Inspector lists every class, property and method of InDesign's scripting DOM, read from your own InDesign, plugins' classes included.
- Lets AI agents run code in InDesign through the panel, with the `@krommatine/cc3-mcp` helper, once you allow it.

## Use it

Get it from [Adobe Exchange](https://exchange.adobe.com/apps/cc/9b51f949/command-console-iii); its page on [krommatine.eu](https://www.krommatine.eu/plugins/command-console-iii/) shows what it does. Then read the [user guide](docs/guide/README.md): the Console, the two engines, results and copying, the Inspector, Preferences, AI agents, limitations, troubleshooting and privacy. [`CHANGELOG.md`](CHANGELOG.md) lists what changed in each version.

## Build it

You need Node.js and [pnpm](https://pnpm.io/).

```sh
pnpm install
pnpm build           # panel, agent helper and plugin into dist/
```

Load `dist/manifest.json` in Adobe's UXP Developer Tool while InDesign is running, then open **Plug-Ins > Command Console III**. A build from source installs beside the release from Exchange.

[`docs/DEVELOPING.md`](docs/DEVELOPING.md) is the guide for working on the code: the dev loop, the tests, how the pieces fit together and the rules the code follows.

## Contributing

Open an issue first for anything bigger than a small fix. A pull request needs tests that fail without the change, negative cases included, and a clean `vp check` and `pnpm test`. A change a user would notice also edits the user guide and `CHANGELOG.md`.

## Support the project

Command Console III, and the other open-source tools I'm releasing for InDesign developers, is free and stays free. If it saves you time, or your team depends on it, you can help keep it maintained:

- [GitHub Sponsors](https://github.com/sponsors/vamitul): monthly or one-time
- [Buy Me a Coffee](https://buymeacoffee.com/vamitul): a quick one-off thank-you

## Licence

The code is under the [MIT licence](LICENSE). The name Command Console III, the icon, the Krommatine signature and the links to krommatine.eu are not: a fork you distribute replaces them. A build that sends usage data to its own endpoint links its own privacy and notice pages. Adobe and InDesign are trademarks of Adobe Inc. This project is not affiliated with or endorsed by Adobe.
