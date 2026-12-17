# The Inspector

The **Inspector** tab documents InDesign's scripting objects, read from the InDesign it runs in,
plugins' classes included. It keeps its place while you switch to the Console and back.

## Finding a class or member

Type in the search field at the top: a class name, its initials (`tf` for `TextFrame`),
`Class.member` (`TextFrame.contents`), or a member alone (`contents`). Up / Down choose, Enter
goes, and `/` puts the cursor in the field.

With **advanced search** on (Preferences > Inspector), `type:Swatch` finds the members of that
type and `help:baseline` searches the help text.

The **class list** (the button left of Back) lists every class, by suite or A to Z.

## A class page

- What the class is, what it extends, its help, its subclasses, and where it is returned.
- Its properties, methods and constants. Click a member for its full help, type and arguments.
- **What a property returns and what it accepts are shown apart:** `fillColor` reads
  `returns Swatch · accepts Swatch | String`, so you can see that a swatch name works.
- **Corrections, marked CC3:** where InDesign's own description is wrong or baffling, the
  Inspector shows a corrected one with a small **CC3** mark. Hover it for the reason and for what
  InDesign says.
- `Unit` means a measurement: a number in the document's units, or a string with its own unit
  (`"4mm"`).

## The dictionary

The first time the panel opens in an InDesign version, it reads the scripting dictionary: about 6
seconds, with a progress bar, while the console waits. After an InDesign update, or a plugin that
adds scripting classes, a hint offers **Update now**; Preferences > Inspector has **Regenerate**.

The Inspector documents the ExtendScript side of InDesign. Core JavaScript and ScriptUI are not in
it yet.
