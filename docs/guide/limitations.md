# Limitations and gotchas

## In Command Console III

- **No keyboard shortcuts** beyond Enter, Shift+Enter and the editor's own keys: InDesign takes
  many Ctrl chords before a panel sees them, so nothing depends on one.
- **No limit on breadth:** a huge array or object is sent whole, however long it is.
- **A copy holds only what the engine sent**: parts deeper than Max depth are marked.
- **The Inspector documents ExtendScript only**; Core JavaScript and ScriptUI are not in it yet.
- **In UXP, `$M` starts empty in every command** ([The two engines](engines.md#m-session-memory)).

## In InDesign

- After a plugin update, **restart InDesign**: ExtendScript keeps the old plugin code until then.
- InDesign 2026 takes most Ctrl chords (Ctrl+Enter, Ctrl+E ...) before a panel sees them.
- On Windows, after switching from another program, click the panel's tab before its input, or
  typing may not arrive.

## In scripting generally

- **ExtendScript** has no `Promise`, `async`, getters or setters, and no regular-expression
  lookbehind or named groups. With Babel off, `a ? b : c ? d : e` and `a || b && c` group the
  wrong way: parenthesise.
- **`#target` and `#include` fail with Babel on** ([The two engines](engines.md#extendscript)).
- **UXP** collections have no `[0]` (use `item(0)`); nothing is kept between commands; some
  properties give a Promise (`doc.fullName`): `await` them; enumerations compare with `equals()`,
  not `===`.
- **UXP has no `alert`**; use `console.log`.
- `for...in` over an array in ExtendScript also lists the added array methods; use `for...of` or
  a plain loop.
