# The Console

Type code, press Enter, see the result. Everything you ran stays above the input.

## Running code

- **Enter runs. Shift+Enter starts a new line.** Arrow Up / Down bring back earlier commands
  when the cursor is on the first or last line.
- There is **no timeout**: a command runs as long as it needs, and Run shows that it is running.
  Commands take turns; while one runs, Enter waits.
- A **UXP** command still running after 30 seconds offers **Stop waiting**. That frees the
  console for your next command; it does not stop the command in InDesign, and nothing it returns
  later is shown.
- `console.log`, `console.warn` and `console.error` work in both engines and show under the
  command.

## Engine and filter

Two controls look alike and do different things:

- **The engine button in the status bar** picks the engine that **Enter runs** ([The two
  engines](engines.md)).
- **The chips at the top** (ExtendScript, UXP, All) filter **which engine's entries the output
  shows**. They never change the engine. Clicking a chip changes only what you see; the next
  command still runs in the status bar's engine.

Switching the engine moves the filter to it, so you see the engine you are running. The exception
is a filter you set yourself to the other engine or to All: that one stays. Messages from the
panel itself show under every filter.

## Metacommands

| Command               | Does                                                    |
| --------------------- | ------------------------------------------------------- |
| `:cls [all\|uxp\|es]` | Clears the output; by default only the active engine's. |
| `:history clear`      | Clears the input history.                               |
| `:reset`              | Starts the ExtendScript session over: empties `$M`.     |
| `:help`               | Names the build, then lists the metacommands.           |

## Undo

With **Undo per command** on (status bar), a command is one named step in Edit > Undo. In UXP
this covers what the command does before its first `await`; each change after it is a step of
its own.

## Babel (ExtendScript)

ExtendScript understands only old JavaScript (ES3). The panel translates your code with Babel
first, so arrow functions, `const`, classes, destructuring and template strings work. The status
bar's **Babel** toggle turns this off, for code that must reach ExtendScript exactly as typed.

## Init scripts

Each engine has an **init script** that runs just before every command, so whatever it sets up
is there for the command to use. Edit it in Preferences > ExtendScript Init / UXP Init.

It saves typing. Put this line in the init script:

```
var doc = app.documents.length ? app.documents.item(0) : null;
```

and every command can say `doc.pages.length` instead of `app.activeDocument.pages.length`. The
test for `app.documents.length` keeps the init script quiet when no document is open.

A broken init script shows a warning and the command still runs. Helpers you define there work the
same way: `function mm(pt) { return pt * 25.4 / 72; }` makes `mm(72)` work in every command. More
in [The two engines](engines.md#m-session-memory).

## Hints

Now and then a short hint appears under the top bar, for example "did you mean to `await` it?"
when a UXP result is a Promise. Each has **Don't show again**; Preferences brings them back.

## Appearance

Font size, the console font (Source Code Pro, JetBrains Mono or Fira Code, with optional
ligatures) and high contrast are in Preferences > General. Font size scales the code and the
results, not the rest of the panel.
