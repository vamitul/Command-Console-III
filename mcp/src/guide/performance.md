# Fast, safe scripts

Every DOM read or write is a round trip to InDesign. Most slow scripts make too many.

## Fewer round trips

- **Loop over `everyItem().getElements()`**, not a live collection: each `length` and `item(i)` asks InDesign again.
- **Read or set a property for a whole collection through `everyItem()`**: one trip instead of one per item.
- **Set many properties at once** through `.properties = { … }` or at creation, `add({ … })`: one trip instead of one per property. Unknown keys are dropped silently.
- **Read text once** (`story.contents`) and work on the string in JS.
- Turn redraw off for long work, `app.scriptPreferences.enableRedraw = false`, and put it back in a `finally`.

## Guard, do not catch

- Check `isValid`, `length` and `typeof` before touching an object rather than wrapping the call in try/catch: in ExtendScript a try makes InDesign prepare the document for rollback, which costs time.
- `frame.properties.geometricBounds` returns `undefined` for an object in an invalid state where `frame.geometricBounds` throws.

## Undo and rollback (ExtendScript)

- `app.doScript(fn, ScriptLanguage.JAVASCRIPT, [], UndoModes.ENTIRE_SCRIPT, "name")` groups a function's changes into one undo step; it commits only when the function returns normally. An error escaping it reverts the whole block, which suits try-and-abandon work (fitting text, say).
- Under `FAST_ENTIRE_SCRIPT` an error raised by InDesign itself reverts the whole run even if you catch it, with no sign: use `ENTIRE_SCRIPT` when you catch errors inside.
- Command Console III already makes each of your runs one undo step: nest a `doScript` only for a rollback of your own.

## Long runs

- Save as you go with `doc.save(File(doc.fullName))`: it flattens the transaction stack; `doc.save()` alone does not.
- Keep functions short and self-contained, set large holds to `null`, and close documents you opened (`doc.close(SaveOptions.NO)`).
- Write as if no one is watching: no dialogs, no `alert()`, no reliance on the active document when a reference will do. A dialog blocks the run until someone answers it.

## Before you change the user's document

- Read first: `get_context`, `inspect`, `render`. Change only what the user asked for, and say what you changed.
- Put back any preference you change (units, find/change, export, redraw) in a `finally`.
- Test a GREP's matches with `findGrep()` before `changeGrep()`.
