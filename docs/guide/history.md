# History and saved data

- Output, input history and settings **survive an InDesign restart**. A command is saved before
  it runs, so one that crashes InDesign is still in the history.
- Up to **10,000 entries** and **10,000 history lines** are kept (Preferences > Memory). The
  oldest go first, and the first time that happens the console says so.
- `:cls` clears the output; `:history clear` clears the input history.

## Where it is kept

Each InDesign version keeps its own output, history and settings, in:

- **Windows:** `%APPDATA%\Command-Console-III\IDSN\Version <major>`
- **macOS:** `~/Library/Application Support/Command-Console-III/IDSN/Version <major>`

`<major>` is InDesign's major version: 20 for 2025, 21 for 2026. The folder holds
`console.jsonl` (the output and input history, one line per record), `settings.json` and
`dictionary.json`, the Inspector's copy of the scripting dictionary. It outlives updating, removing and reinstalling the plugin.

Deleting `dictionary.json` is always safe: the panel reads the dictionary again.
