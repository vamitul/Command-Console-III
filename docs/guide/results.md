# Results and copying

## Reading a result

Every result and every `console.log` is drawn as a tree. Whatever can be opened (an object, an
array, an InDesign object's properties) opens with a click, level by level.

- InDesign objects show as their class, `[Page]`; collections with their count, `Pages (3)`;
  enumerations by name, `Justification.LEFT_ALIGN`.
- A result opens at most **Max depth** levels deep (Preferences > Memory, default 4). Raise it to
  see deeper, and run the command again.

## Errors

A failed command shows the error's name, its message and the line in your command, and on UXP the
stack of your own code. An `Error` you return as a value is shown as data, not as a failure.

## Enumerations

Many enumerations share a number (`NONE` is in 40 of them), so the number alone does not say which
one a value came from. The console works it out from where your command read it:
`app.textWrapPreferences.textWrapMode` shows `TextWrapModes.NONE`. When it cannot tell (a value in
a variable or an array you built), it shows its best guess in italics, then `or 39 others`: click
that for every candidate.

## Links to the Inspector

Class names, collections and enumeration values in a result are links: click one to open its page
in the [Inspector](inspector.md), and use Back to return. Resting the pointer on a name shows a
short card with its help.

## Copying

Right-click a result, any row of it, or a log line:

- **Copy as text:** the value as you read it.
- **Copy as JSON:** valid JSON. Enumerations, units and dates become strings; `NaN` and `Infinity`
  become `null`.
- On a `File` or `Folder`, its path in three forms: native, as a string literal ready to paste into
  code, and ExtendScript's (`/C/Users/me/a b.txt`).

A copy holds the whole value, opened or not. It holds only what the engine sent, though: parts
deeper than Max depth are marked `not sent`, and the copy says it is incomplete.
