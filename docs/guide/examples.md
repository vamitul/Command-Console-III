# Examples

Commands to copy into the console and adapt. They are **ExtendScript** unless marked **UXP**; the
engine button in the status bar switches. Most need a document open: `app.documents.add()` makes
one.

## Look around

```
app.activeDocument.pages[0].properties
```

Every property of the first page with its value. Click the result to open it, and open any value
inside it. The same works for whatever you have selected:

```
app.selection[0].properties
```

To see what kind of object something is, run it bare (`app.selection[0]`) and click its class
name: the Inspector opens on that class.

## Lists in one go: `everyItem()`

`everyItem()` reads a property of every item in a collection in one trip to InDesign, much faster
than a loop:

```
app.activeDocument.paragraphStyles.everyItem().name
```

```
app.activeDocument.fonts.everyItem().name
```

To work with the items themselves, take them as an array with `getElements()`. Modern JavaScript
works on ExtendScript here, because the panel translates it:

```
app.activeDocument.stories.everyItem().getElements().filter(s => s.overflows).length
```

That counts the overset stories. The empty text frames:

```
app.activeDocument.textFrames.everyItem().getElements().filter(f => f.contents === "")
```

The links that are missing or out of date:

```
app.activeDocument.links.everyItem().getElements()
  .filter(l => l.status !== LinkStatus.NORMAL)
  .map(l => l.name)
```

(Shift+Enter starts a new line; Enter runs.)

## Logging

`console.log` prints under the command, as many times as you call it:

```
app.activeDocument.pages.everyItem().getElements()
  .forEach(p => console.log(p.name, p.textFrames.length))
```

## Change things

Turn on **Undo per command** in the status bar first: then each command is one step in Edit >
Undo, named after it.

```
app.activeDocument.pages[0].textFrames.add({ geometricBounds: [20, 20, 40, 100], contents: "Hello" })
```

The bounds are top, left, bottom, right, in the document's ruler units.

```
app.activeDocument.pages[0].textFrames.everyItem().fillColor = "Yellow"
```

A property that takes an object often takes its name too: here a swatch name. Applying a style to
the story of the selected frame:

```
app.selection[0].parentStory.appliedParagraphStyle =
  app.activeDocument.paragraphStyles.itemByName("[Basic Paragraph]")
```

## Enumerations

```
app.activeDocument.textFrames[0].textFramePreferences.verticalJustification
```

shows `VerticalJustification.TOP_ALIGN`, not a bare number. Click `VerticalJustification` to see
its other values in the Inspector.

## Keep something for later: `$M`

```
$M.frames = app.activeDocument.textFrames.everyItem().getElements()
```

then, in the next command:

```
$M.frames.length
```

More on this, and how it differs in UXP: [The two engines](engines.md#m-session-memory).

## UXP

Switch the engine to UXP for these.

```
app.activeDocument.pages.item(0).name
```

UXP collections have no `[0]`: use `item(0)`. A command with several statements gives its value
with `return`:

```
const doc = app.activeDocument;
const names = doc.paragraphStyles.everyItem().name;
return names.length;
```

Some UXP properties give a Promise. `await` works at the top of a command:

```
await app.activeDocument.fullName
```

On a document that was never saved this throws: it has no file yet.
