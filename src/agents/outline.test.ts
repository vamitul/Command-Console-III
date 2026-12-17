import { describe, expect, it, vi } from "vite-plus/test";
import { outline, toOutline } from "./outline";
import { INSPECT_BUSY } from "./inspect";

const styles = (names: string[]) => ({ total: names.length, names });
const OUTLINE = {
  document: {
    name: "Book.indd",
    specifier: "/document[@id=1]",
    path: "C:/Work/Book.indd",
    saved: true,
    modified: false,
    width: 612,
    height: 792,
    facingPages: true,
  },
  limit: 2,
  pages: {
    total: 3,
    items: [
      { name: "1", position: 1, master: "A-Parent", items: 2 },
      { name: "2", position: 2, master: null, items: 0 },
    ],
  },
  masters: { total: 1, items: [{ name: "A-Parent", pages: 2 }] },
  stories: {
    total: 1,
    items: [
      {
        specifier: "/document[@id=1]//story[@id=200]",
        characters: 120,
        paragraphs: 3,
        frames: 1,
        overset: false,
        overrides: 1,
        styles: ["Body"],
        text: "Hello",
      },
    ],
  },
  styles: {
    paragraph: styles(["[No Paragraph Style]", "Body"]),
    character: styles([]),
    object: { total: 5, names: ["[None]", "[Basic Graphics Frame]"] },
    table: styles([]),
    cell: styles([]),
  },
  overrides: { paragraphs: 1, stories: 1 },
  layers: { total: 1, items: [{ name: "Layer 1", visible: true, locked: false, items: 2 }] },
  links: {
    total: 1,
    byStatus: { NORMAL: 1 },
    items: [{ name: "a.png", status: "NORMAL", page: "1", path: "C:/a.png" }],
  },
  ms: 12,
};

describe("toOutline", () => {
  it("takes a well-formed outline as it is", () => {
    expect(toOutline(OUTLINE)).toEqual(OUTLINE);
    expect(toOutline({ ...OUTLINE, document: { ...OUTLINE.document, path: null } })).not.toBeNull();
  });

  it("refuses an outline with a bad field anywhere (negative)", () => {
    const bad: unknown[] = [
      null,
      [],
      { ...OUTLINE, limit: 0 },
      { ...OUTLINE, ms: -1 },
      { ...OUTLINE, document: { ...OUTLINE.document, saved: "yes" } },
      { ...OUTLINE, document: { ...OUTLINE.document, width: Number.NaN } },
      // more items than the limit, or than the total
      {
        ...OUTLINE,
        pages: { total: 3, items: [...OUTLINE.pages.items, OUTLINE.pages.items[0]] },
      },
      { ...OUTLINE, masters: { total: 0, items: OUTLINE.masters.items } },
      {
        ...OUTLINE,
        pages: { total: 3, items: [{ name: 1, position: 1, master: null, items: 0 }] },
      },
      {
        ...OUTLINE,
        stories: { total: 1, items: [{ ...OUTLINE.stories.items[0], styles: [3] }] },
      },
      { ...OUTLINE, stories: { total: 1, items: [{ ...OUTLINE.stories.items[0], text: null }] } },
      { ...OUTLINE, styles: { ...OUTLINE.styles, cell: undefined } },
      { ...OUTLINE, styles: { ...OUTLINE.styles, object: { total: 1, names: ["a", "b"] } } },
      { ...OUTLINE, overrides: { paragraphs: 1 } },
      {
        ...OUTLINE,
        layers: { total: 1, items: [{ name: "L", visible: 1, locked: false, items: 0 }] },
      },
      { ...OUTLINE, links: { ...OUTLINE.links, byStatus: { NORMAL: "1" } } },
      { ...OUTLINE, links: { total: 1, items: OUTLINE.links.items } },
    ];
    for (const v of bad) expect(toOutline(v), JSON.stringify(v)).toBeNull();
  });
});

describe("outline", () => {
  it("asks the engine with the default limit, and answers the checked outline", async () => {
    const run = vi.fn().mockResolvedValue({ ok: true, data: OUTLINE });
    await expect(outline({}, run)).resolves.toEqual({ outline: OUTLINE });
    expect(run).toHaveBeenCalledWith({ document: undefined, limit: 100 });
    await outline({ document: "/document[@id=1]", limit: 2 }, run);
    expect(run).toHaveBeenLastCalledWith({ document: "/document[@id=1]", limit: 2 });
  });

  it("answers the engine's failure, a busy engine and a bad answer as errors (negative)", async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, message: "No document is open" })
      .mockResolvedValueOnce({ ok: false, message: "busy", busy: true })
      .mockResolvedValueOnce({ ok: true, data: { pages: 1 } });
    await expect(outline({}, run)).resolves.toEqual({ error: "No document is open" });
    await expect(outline({}, run)).resolves.toEqual({ error: INSPECT_BUSY });
    await expect(outline({}, run)).resolves.toEqual({
      error: "The outline engine sent an answer that is not an outline",
    });
  });
});
