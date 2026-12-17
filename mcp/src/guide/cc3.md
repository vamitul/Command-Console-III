# How Command Console III runs your code

Read this first. It is how `run_script` behaves, in both engines.

## Every run

- **One run at a time.** Your runs and the user's take turns; a call waits while the console is busy.
- **One undo step**, named `Agent: <first line>` (40 characters at most), whatever the user's Undo setting says. The user can undo your run with one Ctrl+Z. Start the code with a comment (`// Style the headings`) and that is the name in Edit > Undo and in the console, not a line like `const doc = app.activeDocument;` that every run shares.
- **It shows in the user's console**, marked as yours. `get_history` reads the console back: what the user ran, what failed, your own earlier runs.
- **The answer** is CC3's serialized envelope: `{ ok, value | error, logs, durationMs }`. A DOM object comes back as its class and properties, to the panel's Max depth; a collection as its class and length.
- **Long lists: return one string.** Every value in the envelope is wrapped as `{ dataType, response }`, so an array of 400 names comes back many times its size. Return `JSON.stringify(list)` (or `list.join("\n")`) instead.
- **A failed run keeps what it did before the error.** Its answer says `documentChanged: true` when it changed an open document, `false` when it changed nothing. The run is still one undo step: `app.activeDocument.undo()` in your next run takes it back, while it is the newest step.
- **A user's init script** for that engine runs before your code, every time. `get_context` tells you nothing about it; if names appear defined that you did not define, that is why.
- **`alert()` and `confirm()` open InDesign's own modal dialog** and the run waits on it. Never use them. If a run hangs, call `screenshot`: it shows a dialog blocking InDesign and lists its text.
- **Pointing.** To show the user an object, `highlight` its specifier: it is selected and the window zooms to it. To ask which object they mean, tell them to click it and call `wait_for_selection`; their next selection comes back with its specifiers.
- **Trying changes: a sandbox.** `run_script` with `sandbox: true` runs on a hidden copy of the document, closed unsaved and deleted after; `render` in the same call shows you a page of the copy before it closes. Address the copy as `sandboxDocument` (both engines). The copy has no window and can never be the active document: `app.activeDocument` and `app.documents[0]` are still the user's document, so code written for it changes the real one. CC3 undoes a run's step if it reached the user's document anyway, and says so in `sandbox.original`.
- **Structure first.** `outline` gives a document's pages, stories, styles, local overrides, layers and links in one call, with specifiers: cheaper than many runs or `inspect` pages.
- **Specifiers.** `get_context` and `inspect` name objects by specifier (`/document[@id=1]//rectangle[@id=239]`). Get the object back in ExtendScript with `resolve(spec)`; in UXP with `app.doScript("resolve(arguments[0])", ScriptLanguage.JAVASCRIPT, [spec], UndoModes.AUTO_UNDO)`. A text specifier counts characters in its story: an edit earlier in the story moves it. Page items are named by id and stay put.

## ExtendScript runs

- **The result is the last expression's value.** No `return` at the top level.
- **The Babel step** (on unless the user turned it off; `get_context` says, `cc3.transpileBypass`) rewrites modern syntax to ES3: `let`/`const`, arrows, classes, template literals, spread, destructuring, `for…of`, generators, `?.`, `??`, `**`. **CC3's polyfills** add the ES5+ library: array methods (`forEach`, `map`, `filter`, `find`, `includes`, …), `Object.keys/values/entries/assign/create`, `bind`, string methods (`trim`, `startsWith`, `padStart`, …), `Date.now`, `toISOString`, `Map`, `Set`, `JSON`.
- **Still missing**, Babel or not: `Promise`, `async`/`await`, `Symbol`, `Proxy`, `Reflect`, `BigInt`, typed arrays, `setTimeout`, `globalThis`, `require`, getters and setters, regex lookbehind (it silently never matches), named groups, the `y` flag. Call `check_extendscript` on code you are unsure of; each ExtendScript run's answer carries its warnings too.
- **Globals persist between runs** (CC3's own named engine): a `var` or function you define stays for the next run, the user's runs included, until the user types `:reset`. `$M` is an object kept for exactly that. Do not leave large objects in globals.
- **Errors**: every error is a plain `Error` (`new TypeError(m).name` is `"Error"`); its line counts from your code's first line, and an error inside Babel's helpers has none.

## UXP runs

- **The last expression gives the value, as in ExtendScript.** `var d = app.activeDocument; d.name` gives the name. Code that ends in a declaration, an `if`, a block or a loop gives `undefined`; an explicit `return` gives its own value.
- **Top-level `await`** works. Some properties and calls give a Promise (`doc.fullName`, the file APIs): `await` them, or the answer shows `Promise`.
- **Nothing persists between runs**: every run gets a fresh context. Within one run `$M` exists.
- **Undo** groups what the run does before its first `await`; each change after an `await` is an undo step of its own.
- `require("indesign")` gives `app` and the enums; `require("uxp")` the storage and other UXP modules.
