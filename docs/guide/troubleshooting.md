# Troubleshooting

**The panel is not in the menu.** It is under **Plug-Ins**, not Window.

**A command is refused, and a progress bar shows.** The panel is reading the scripting
dictionary (about 6 seconds, the first time in each InDesign version). Wait for it; if it fails,
**Retry**.

**The Inspector looks empty or out of date.** Press **Update now** when the hint offers it, or
Preferences > Inspector > **Regenerate**.

**An update did not change anything in ExtendScript.** Restart InDesign.

**My ExtendScript gives a wrong result with no error.** Look for a regular-expression lookbehind
(it never matches) and, with Babel off, for nested ternaries or `a || b && c`: parenthesise.

**`#target` is a SyntaxError.** Leave the line out, or turn Babel off.

**A UXP command shows `Promise`.** `await` it.

**`$M` is empty in UXP.** UXP keeps nothing between commands; fill `$M` from the UXP init script
([The two engines](engines.md#m-session-memory)).

**`pages[0]` is `undefined` in UXP.** Use `pages.item(0)`.

**A UXP command with several lines shows `undefined`.** End it with `return` and the value.

**Enter does nothing.** Another command is still running; commands take turns. A UXP command
offers **Stop waiting** after 30 seconds.

**Typing does not reach the input** (Windows, after switching from another program). Click the
panel's tab first, then the input.

**A hint no longer shows.** Its "Don't show again" was clicked; Preferences brings hints back.

**Older output is gone.** The console keeps 10,000 entries by default, and said so when it first
dropped the oldest. Raise the limit in Preferences > Memory.

**Where is my data?** See [History and saved data](history.md#where-it-is-kept).
