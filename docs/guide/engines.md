# The two engines

InDesign has two script engines, and CC3 runs your command in either. Switch with the engine
button in the status bar: it decides what Enter runs. The chips at the top of the output only
filter which engine's entries you see; clicking one never switches the engine. Switching the
engine moves the filter to it, unless you had set the filter to the other engine or to All.

|                  | ExtendScript                                         | UXP                                        |
| ---------------- | ---------------------------------------------------- | ------------------------------------------ |
| Language         | Old JavaScript (ES3); the panel translates modern JS | Modern JavaScript                          |
| Between commands | `$M` is kept until `:reset`                          | Nothing is kept; each command starts fresh |
| Async            | No `Promise` or `async`                              | `await` works at the top of a command      |
| Collections      | `pages[0]`                                           | `pages.item(0)`; `pages[0]` is `undefined` |
| Undo per command | The whole command                                    | Up to the first `await`                    |

## ExtendScript

- **Modern syntax works**, because the panel translates it with Babel and adds the newer array,
  string and object methods, `Map`, `Set` and `JSON`: classes, arrow functions, spread,
  destructuring, `for...of`, template strings.
- **What it cannot add:** `Promise`, `async` and an event loop; getters and setters (a class
  `get` or `set` throws a clear error); regular-expression lookbehind (it silently never matches)
  and named groups.
- **`#target` and `#include` fail with Babel on.** Leave them out (the command already runs in
  InDesign), turn Babel off, or write `//@target` / `//@include`, which gets past Babel but is
  risky.
- With Babel off, ExtendScript's own grouping applies: `a ? b : c ? d : e` takes the wrong branch,
  and `a || b && c` runs as `(a || b) && c`. Parenthesise.
- Results can show ExtendScript's own types: `File`, `Folder`, XML, `UnitValue`.

## UXP

- **The value of a command is its last expression**, as in ExtendScript:
  `const d = app.activeDocument; d.name` shows the name. A command that ends in a declaration, an
  `if` or a loop shows `undefined`; `return` works too.
- **`await` works at the top of a command.** Some properties and calls give a Promise
  (`doc.fullName`, file and network APIs): `await` them. A Promise you did not await shows as
  `Promise`, and a hint asks whether you meant to.
- An enumeration value compares with `equals()`, not `===`.
- UXP's own class names are minified: a file entry shows as `Object "n"`. It still opens as a tree
  of its properties.
- An init script that uses `await` makes every UXP command async.

## `$M`: session memory

`$M` is an empty object the panel gives every command, for keeping things between commands.

**In ExtendScript** it lasts until `:reset`, or until InDesign quits:

```
$M.doc = app.activeDocument
```

```
$M.doc.pages.length        // a later command: $M.doc is still there
```

```
$M.count = ($M.count || 0) + 1   // 1, then 2, 3... each time you run it
```

A `var` or `const` in a command belongs to that command only; keep anything you want later in
`$M`.

**In UXP nothing survives a command**: `$M` starts empty every time, and a hint says so when a
command uses it. To have the same helpers in every UXP command, put them in the **UXP init
script** (Preferences > UXP Init), which runs before each command:

```
$M.mm = (pt) => pt * 25.4 / 72;
const doc = app.documents.length ? app.activeDocument : null;
```

Every UXP command can then use `$M.mm(72)` and `doc`. The same works in the ExtendScript init
script, for helpers you want even after a `:reset`.

## Dialogs

In ExtendScript, `alert()` and `confirm()` are InDesign's own dialogs and wait for a click. A UXP
command has no `alert` (`alert is not defined`): use `console.log` to see a value.

## On both

- Both engines see the same InDesign. The Inspector documents the ExtendScript side; UXP's objects
  match it, except that enumeration values are objects and every object adds `constructorName` and
  `equals()`.
