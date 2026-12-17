# ExtendScript: the language

InDesign's ExtendScript is an ES3 engine with its own quirks. Command Console III's Babel step and polyfills cover most of modern JavaScript (see the `cc3` topic); these are the traps that remain, measured in real InDesign.

## Parsing and grouping

- **`?:` groups left to right.** A bare ternary in another's else branch takes the wrong branch, with no error; one in the then branch does not compile. Parenthesise: `a ? b : (c ? d : e)`. The Babel step adds the parentheses for you; with it off, you must.
- **`&&` ranks with `||`, and `&` with `^` and `|`,** each group read left to right: `a || b && c` runs as `(a || b) && c`. Parenthesise the right operand: `a || (b && c)`. Same rule as above for the Babel step.
- **Without the Babel step**: `let`, template literals, getters, shorthand properties and a reserved word as an object key (`{default: 1}`) are SyntaxErrors; an arrow function misparses silently; `'\u{41}'` reads as `u{41}`. `const` and trailing commas are fine.
- **Regular expressions** have no lookbehind (`(?<=…)` silently never matches), no named groups, and only the `g`, `i` and `m` flags. Lookahead, non-capturing and lazy groups work.
- Source text loses zero-width joiners, zero-width non-joiners and byte-order marks, inside string literals too, and a raw NUL becomes a space; write them as `‍` escapes.

## Scope and state

- **`var` has no block scope**: a `var` inside `for` or `if` belongs to the whole function, and reading it before assignment gives `undefined`, not an error.
- **Closures in a loop share one variable.** Wrap the body in a function taking the loop value as a parameter.
- **`#include`** pastes the file in at that point, into one shared global namespace. CC3's Babel step cannot parse `#target` or `#include` lines: leave them out, the code already runs in InDesign.
- A named `#targetengine` keeps variables, functions and prototype patches until InDesign restarts.

## Errors

- **Every error is a plain `Error`**: `new TypeError(m)` has `name` `"Error"`, and `instanceof` cannot tell the subclasses apart. Check `message`.
- An error's `line` is relative to the script that threw it; `$.stack` has no line numbers.
- **Check `isValid` rather than wrapping DOM calls in try/catch:** a try makes InDesign prepare the document for rollback, which costs time.

## No event loop

- No `setTimeout`, `setInterval`, `Promise` or `async`/`await`. Every call blocks and nothing else runs meanwhile. `app.idleTasks` fire only when InDesign is idle, and an orphaned one outlives the script.
- Long work should be chunked, and should save as it goes: `doc.save(File(doc.fullName))` flattens the transaction stack; a bare `doc.save()` does not.

## Seeing what an object holds

- `obj.reflect.properties` and `obj.reflect.methods` list an object's members (methods with empty `arguments`); `obj.toSource()` shows a value. Faster than guessing; `lookup_api` gives the documented API and `inspect` the live values.

## Memory

- The garbage collector counts references and cannot free DOM circular references: keep functions short and self-contained, set large holds to `null`, call `$.gc()` twice, close documents you opened.
