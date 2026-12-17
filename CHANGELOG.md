# Changelog

What changed in each version, for someone who uses the panel. The [user guide](docs/guide/README.md) describes the current version in full.

## 1.0.0

The first release: a rewrite of Command Console II as a UXP plugin, for InDesign 2026 or later.

- **The Console**: run code in either of InDesign's engines, ExtendScript or UXP, and read the result as an expandable tree.
- **The Inspector**: documents InDesign's scripting objects, read from the running InDesign, so plugins' classes are listed too.
- **AI agents**: MCP clients can run code in InDesign through the panel once you allow it, with the `@krommatine/cc3-mcp` helper.

### Changes from Command Console II

- A UXP panel, not CEP, with a second engine (UXP) beside ExtendScript.
- No theme picker: the panel follows InDesign's interface brightness.
- Enter runs, and nothing needs a keyboard chord: InDesign takes some before the panel sees them.
- `:cls` clears one engine by default.
- Results show as an expandable tree, not as text.
- History is capped (10,000 entries, settable); Command Console II kept everything.
- The Inspector lists members A–Z by default, with a setting for the dictionary's own order. Enumeration values keep their declared order.
- The Inspector's help keeps its full stops, and a note keeps the word `Note`.
- Console results link to the Inspector for collections, enumeration values and reflections, as well as DOM objects.
- An enumeration value shows the one enumeration it was read as, not every enumeration that shares its number. Enumerations with a single value (`NothingEnum`) are recognised.
