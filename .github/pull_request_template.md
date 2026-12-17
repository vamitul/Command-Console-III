## What and why

<!-- The change, and the open item or issue it answers (O##, #n). -->

## Tests (R27: nothing merges without them)

- [ ] Every behaviour this changes has a test that fails without the change.
- [ ] Negative cases too: bad input, an absent document, error paths, boundary values.
- [ ] A defect found and not fixed here is an `it.fails("… [O##]")` with its open node — never a
      skipped, deleted or weakened test.
- [ ] Tests listed below, by file and name.

## Verification

- [ ] `pnpm gate` — paste the summary lines.
- [ ] `pnpm test:indesign` — if engine-side (R10): numbers.
- [ ] `pnpm test:panel` — if it changes what the real panel shows or does: numbers.
- [ ] What is left for the manual pass (`CC3-G06`), if anything.

## Knowledge

- [ ] The brain entries this makes true are edited in place (brain commits, not in this PR); the project STATE updated with `state`; `pnpm brain` clean.
