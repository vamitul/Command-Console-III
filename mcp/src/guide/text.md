# Text, styles, tables and GREP

## Stories and frames

- **A story is the text; frames only show it.** Deleting a frame in the middle of a thread reflows the text, it does not lose it. **Overset** means the story holds more than its frames show: nothing is deleted, and it is common. A frame can show no characters and still overflow: check `overflows` and the story's last insertion point's `parentTextFrames`.
- `frame.nextTextFrame = other` inserts into the chain; `null` splits the story.
- **InDesign turns recomposition off during a script**: geometry, overset and line breaks can be stale until you recompose (`doc.recompose()`, costly; `table.recompose()` before reading cell overflow or row heights).
- The paragraph composer looks at the whole paragraph: an edit upstream can push a line into the next frame.

## Characters and contents

- **`\r` is the paragraph break; `\n` a forced line break**; `\r\n` gives both.
- **`paragraph.contents` includes the paragraph mark**: write it back with a trailing `\r` or the paragraph merges with the next.
- **`Character.contents` can be a SpecialCharacters enumerator** (dashes, non-breaking space, curly quotes), which concatenates as a number. Compare against the enum, or read `story.contents` as a whole string.
- Assigning `range.contents` re-applies the old formatting runs by offset: shorter text drops later runs, longer text stretches the last one.
- `story.characters` counts an astral character (an emoji) as one; `story.contents.length` counts two: JS offsets misindex DOM characters.
- **Read `story.contents` once and work in JS**: one round trip per character or word is orders of magnitude slower.
- **Words, paragraphs, characters and insertion points are offsets, not ids.** Never keep them across a text edit, and **edit text going backwards** so earlier offsets stay right.

## Styles and overrides

- Format through named styles. Local overrides are invisible when you read the style, and a paragraph's look need not match its applied style.
- Applying a style leaves local overrides in place: call `clearOverrides()` instead of setting the opposite value (which makes another override).
- A style inherits everything from its `basedOn` parent except what it overrides: editing the parent cascades.
- Leading is per character; the largest in a line sets the line. There is no widow/orphan property: use the paragraph's keep options.

## GREP and find/change

- `^` and `$` match the start and end of a **paragraph**, not a wrapped line; `\A` and `\Z` anchor to the story. Match a paragraph return with `\r` (or `~b`); `\n` is a forced line break. `.` does not cross breaks unless single-line mode is on; `\s` also matches special spaces and breaks.
- **Find/change preferences are global app state**: save `app.findGrepPreferences.properties`, reset with `NothingEnum.NOTHING`, set yours, run, and restore in a `finally`.
- **Run `findGrep()` and check what it matches before `changeGrep()`**: a script's change has no per-click undo.
- GREP styles in paragraph styles re-run on every recomposition and slow scripts on heavy documents.

## Tables and notes

- `cell.name` is `"column:row"`, while `table.cells.item(n)` runs row by row: (row, column) guesses come out transposed.
- `table.contents = [...]` with too few values leaves the other cells; too many are dropped; no error.
- `headerRowCount = n` adds n empty rows; to promote a row, set `rows.item(0).rowType = RowTypes.HEADER_ROW`.
- Setting a column's width grows `table.width`: read the width once before a loop of percentages.
- A table's `parent` is a TextFrame while part of it shows, a Story when it is all overset.
- Merge, split and delete rows and columns going backwards, and fetch the collections again after.
- Append to a footnote through `insertionPoints.item(-1)`; assigning its `contents` deletes the number.
