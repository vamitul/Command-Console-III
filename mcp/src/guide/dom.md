# InDesign's document model

Measured or documented in ExtendScript unless it says UXP; the DOM is the same in both.

## References and collections

- **A DOM object is a wrapper holding a query**, resolved when a property is first read, not a pointer. A collection holds no data: every `length` and `item(i)` asks InDesign again, and indices shift as the document changes.
- **Snapshot before you edit structure.** Call `getElements()` on references you keep across a structural edit: an index-based reference can silently rebind to another object. `isValid` returns false for a deleted object but cannot see a rebind.
- **Remove items going backwards**, or from a `getElements()` snapshot, or you skip every other one.
- **`everyItem()`** is one plural reference: reading or setting a property through it is one round trip, not N. `outer.everyItem().inner.everyItem().prop` gives one flat array. Assigning an array to `everyItem().prop` throws (or, for `contents`, sets every item to the first value): loop instead.
- `allPageItems` is a flat plain Array of everything below its container: it has no `everyItem()`.
- `name` is what `itemByName` finds; `label` shows in the Script Label panel; `insertLabel(key, value)` is a hidden key/value store; `id` is stable and read-only.
- An empty object property is `null`; an empty number, text or enum property is `NothingEnum.NOTHING`.

## Pages, spreads and items

- **Page items belong to the spread**; a page is only where an item overlaps. A TextFrame's `parent` is the Spread; use `parentPage` for the page (null on the pasteboard). Pasteboard items are real and appear in `pageItems`.
- **Never do arithmetic on `page.name`**: it may be roman, lettered or prefixed. Use `documentOffset` and show `name` to people. In a facing-pages document page 1 is a lone right-hand page.
- **Parent-page (master) items** cannot be edited on a document page until overridden; an overridden item stays linked for the properties not changed locally.
- A graphic frame and the image in it are separate objects: frame geometry, the image, and its `itemLink`.
- **A properties object passed to `add()` or `.properties` silently drops unknown keys**, and an invalid value drops that key and the keys after it.

## Units and geometry

- `geometricBounds` (`[top, left, bottom, right]`) and `pageWidth` are plain numbers in the ruler units of the moment. **Set `app.scriptPreferences.measurementUnit`** for your script and put it back in a `finally`; do not change the user's view preferences. A unit-suffixed string (`"10mm"`) converts whatever the ruler says.
- `geometricBounds` and `visibleBounds` are the axis-aligned box of the transformed item; `visibleBounds` adds the stroke.
- Under page origin, bounds are read in the ruler of the nearest page; writing them back can move an item to another page. Set `doc.viewPreferences.rulerOrigin` to `RulerOrigin.SPINE_ORIGIN` for scripted geometry (and restore it).
- `item.resolve(...)` returns an array of coordinate pairs: take `[0]`.
- `transform()` compounds on every run; assigning `rotationAngle` is absolute.

## Preferences and state

- **Prefer `doc.*Preferences` to `app.*Preferences`**: the app ones set defaults for new documents. When you must change an app-level one, save it and restore it in a `finally`.
- `app.pdfExportPreferences`, `pngExportPreferences` and the like are never reset between exports: a page range set once leaks into the next export. Pass a preset (`app.pdfExportPresets.itemByName(…)`) where you can.
- **Fonts**: `appliedFont` takes `"Family\tStyle"` with a tab. Setting a font that is not installed does not throw: InDesign substitutes silently, so check `Font.status`.
- **Swatches**: assign Swatch objects to `fillColor`; never hard-code "None", "Black", "Paper" or "Registration" by name: InDesign translates them per locale.
- Set `app.userName` before creating a Note unattended, or a dialog can hang the script.
