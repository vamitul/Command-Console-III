## What and why

<!-- The change, and the issue it answers (#n). -->

## Tests

- [ ] Every behaviour this changes has a test that fails without the change.
- [ ] Negative cases too: bad input, no open document, error paths, boundary values.
- [ ] A defect found and not fixed here is an `it.fails(…)` naming its issue, never a skipped, deleted or weakened test.

## Verification

- [ ] `pnpm exec vp check` and `pnpm test`: paste the summary lines.
- [ ] Tried in InDesign, if it changes what the panel shows or does: which version, and what you checked.
- [ ] The user guide and `CHANGELOG.md` are updated, if a user would notice the change.
