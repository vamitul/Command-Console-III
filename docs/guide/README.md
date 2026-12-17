# Command Console III: user guide

Command Console III (CC3) is a console panel inside Adobe InDesign. You type code, it runs in
InDesign, and the result comes back as a tree you can open, search and copy. A second view, the
Inspector, documents InDesign's scripting objects from the InDesign you are running.

| Page                                      | What it covers                                  |
| ----------------------------------------- | ----------------------------------------------- |
| [Install](install.md)                     | Requirements, installing, updating              |
| [The Console](console.md)                 | Running code, metacommands, undo, init scripts  |
| [Examples](examples.md)                   | Commands to copy and adapt                      |
| [The two engines](engines.md)             | ExtendScript and UXP, `$M`, and how they differ |
| [Results and copying](results.md)         | Reading a result, enums, errors, copying        |
| [History and saved data](history.md)      | What survives a restart, and where it is kept   |
| [The Inspector](inspector.md)             | Browsing the scripting dictionary               |
| [Preferences](preferences.md)             | The settings                                    |
| [AI agents](ai-agents.md)                 | Letting AI assistants work in InDesign          |
| [Limitations and gotchas](limitations.md) | What does not work, and what surprises people   |
| [Troubleshooting](troubleshooting.md)     | When something looks wrong                      |
| [Privacy and usage data](privacy.md)      | What is sent, only if you say so                |

## Five minutes to start

1. Open the panel: **Plug-Ins > Command Console III**.
2. Type `app.documents.add()` and press **Enter**. The new document is the result.
3. Type `app.activeDocument.pages.item(0).properties` and press Enter. Click the result to open it:
   every property of the page, with its value.
4. Run `app.activeDocument.pages.item(0)`: the result is a page. Click its class name, `Page`, and the
   Inspector shows everything a page has, with the help for each.
5. Press **Arrow Up** to bring back a command, change it, run it again.

Then try the [Examples](examples.md).
