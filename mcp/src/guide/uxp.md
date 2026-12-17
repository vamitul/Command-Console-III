# UXP scripting: what differs from ExtendScript

The DOM is the same (`lookup_api` documents it); these are the differences, measured in InDesign.

## Identity, existence and class

- **Never compare DOM objects or enumerators with `===` or `switch`.** `===` is always false, even for the same object or the same enum member. Use `.equals()`: `item.equals(other)`, `para.justification.equals(Justification.LEFT_ALIGN)`. ExtendScript's `==` and `===` do work.
- **Test existence with `.isValid`.** `item(x)` and `itemByName(x)` give an unresolved proxy, never `null`, so `== null` never fires.
- **Read the class with `constructorName`.** An enumerator's `valueOf()` is `{}`: its number cannot be read.
- An invalid object is still an object in UXP (it is `null` in ExtendScript).

## Collections

- **No index access**: `doc.pages[0]` is `undefined`; use `doc.pages.item(0)`. Collections are not iterable: loop with `item(i)` up to `length`, or take `everyItem().getElements()`.
- **`everyItem()` and `itemByRange()` are plural proxies** that act in InDesign's C++ in one call, far faster than a JS loop. Reading a member through one gives an array, except `isValid`, `constructorName` and collection-valued members. Assigning an array to a plural property is refused: set one value for all, or loop.
- **`collection.add({ ...props })`** with a properties bag is the usual form; `add()` matches its arguments by type, not position. `add({ name })` often satisfies a parameter the dictionary marks required, but not always, and a wrong call may crash InDesign.

## Property bags

- `obj.properties` reads every member at once and `obj.properties = { … }` sets many in one call. Bags nest to any depth. **An unknown key is silently ignored**: check the key's spelling with `lookup_api`.
- An unset member reads `NothingEnum.NOTHING` or `null` on a CharacterStyle or CellStyle; on other styles and live text it always resolves.

## Files and paths

- A file parameter takes a path string or a File entry; a folder parameter a string only; a `file://` URL is refused.
- Path getters give storage entries, not strings. `Document.filePath` is the folder holding the document; `Document.fullName` is the file itself, and gives a Promise: `await doc.fullName`.

## The runtime

- `require("indesign")` gives `app` and the enums. `doScript(…, UXPSCRIPT)` runs off the caller's thread in a fresh context and returns `undefined`.
- With no document open, `app.documents.length` is 0, but reading `app.selection` throws "No documents are open".
- A `const` or `let` declared inside a `try { … }` is invisible after it; declare outside, or use `var`.
- Runtime classes such as File have minified constructor names: identify them by behaviour, not name.
- **Events**: an event's specifier does not resolve. Read a `{ ...evt.properties }` snapshot and `evt.constructor.name`, never `isValid` or `constructorName`.
