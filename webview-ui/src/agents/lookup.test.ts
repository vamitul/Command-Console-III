import { describe, expect, it } from "vite-plus/test";
import type { Dictionary } from "../../../types/dictionary";
import type { DictionaryStatusMessage } from "../../../types/messages";
import fixture from "../dev/inspector-fixture.json";
import { correctDictionary } from "../components/inspector/corrections";
import { lookupApi, PAGE_TEXT_MAX, RELATIONS_SHOWN, type LookupSource } from "./lookup";

// InDesign 20.5.5: Application, Justification, PageItem, TextFrame and TextFrames in full, the rest
// without members. Corrected as the page corrects it.
const dictionary = correctDictionary(fixture as unknown as Dictionary);
const READY: DictionaryStatusMessage = {
  state: "ready",
  url: null,
  appVersion: "20.5.5.119",
  domName: "",
  domTime: "",
  classListHash: dictionary.classListHash,
  classes: dictionary.classes.length,
  stale: false,
};
const src: LookupSource = { dictionary, status: READY, readError: null };

function text(query: string, page: { offset?: number; limit?: number } = {}): string {
  const r = lookupApi(src, { query, ...page });
  if (!r.ok) throw new Error(r.message);
  return r.text;
}
const lines = (t: string) => t.split("\n");

describe("lookup_api: a class", () => {
  it("names the dictionary's InDesign first", () => {
    expect(lines(text("TextFrame"))[0]).toBe(
      "Adobe InDesign 20.5.5.119 scripting dictionary (Command Console III).",
    );
  });

  it("gives the class, its help, and every member one line each, A to Z by section", () => {
    const t = text("TextFrame");
    expect(t).toContain(
      "\nclass TextFrame extends PageItem (dynamic: instances take properties of their own)\nA text frame.\n",
    );
    expect(t).toContain("\nProperties:\n");
    expect(t).toContain("\nMethods:\n");
    const props = lines(t.slice(t.indexOf("Properties:"), t.indexOf("Methods:")))
      .filter((l) => l.startsWith("  "))
      .map((l) => l.trim().split(":")[0]!);
    expect(props.length).toBeGreaterThan(100);
    expect(props).toEqual([...props].sort((a, b) => a.localeCompare(b, "en", { numeric: true })));
    expect(t).toMatch(/\n {2}contents: .+ — /);
    expect(t).toMatch(/\n {2}parent: .+ \[readonly\] — /);
    expect(t).toMatch(/\n {2}move\(to\?: .+, by\?: .+\): undefined — Moves the TextFrame/);
    expect(t).toContain('For a member\'s full detail, look up "TextFrame.<member>".');
  });

  it("gives an enum's values as declared, each with its number and four-character code", () => {
    const t = text("Justification");
    expect(t).toContain("\nenum Justification\n");
    expect(t).toContain("\nValues:\n  LEFT_ALIGN = 1818584692 ('left') — Left aligns the text.\n");
    // Declared order, not A to Z: LEFT_ALIGN before CENTER_ALIGN.
    expect(t.indexOf("LEFT_ALIGN")).toBeLessThan(t.indexOf("CENTER_ALIGN"));
  });

  it("gives a collection's element class", () => {
    expect(text("TextFrames")).toContain("\ncollection TextFrames of TextFrame\n");
  });

  it("lists relations, at most RELATIONS_SHOWN of each, counting the rest", () => {
    const line = lines(text("TextFrames")).find((l) => l.startsWith("Properties of this type: "))!;
    expect(line).toMatch(/Document\.textFrames/);
    expect(line).toMatch(/, \+\d+ more$/);
    expect(line.split(", ").length).toBe(RELATIONS_SHOWN + 1);
  });

  it("matches a class name ignoring case when only one class has it", () => {
    expect(text("textframe")).toContain("\nclass TextFrame extends PageItem ");
  });

  it("pages the members with offset and limit, saying where the next page starts", () => {
    const first = text("TextFrames", { limit: 3 });
    expect(first).toContain("Members 1–3 of 16. For more, pass offset: 3.");
    const last = text("TextFrames", { offset: 15, limit: 3 });
    expect(last).toContain("Members 16–16 of 16.");
    expect(last).not.toContain("pass offset");
    expect(last).not.toContain("Properties:");
  });

  it("says when the offset is past the last member (negative)", () => {
    expect(text("TextFrames", { offset: 99 })).toContain(
      "No members from offset 99: the class has 16.",
    );
  });

  it("says when the dictionary was generated from another InDesign or DOM", () => {
    const r = lookupApi({ ...src, status: { ...READY, stale: true } }, { query: "TextFrame" });
    expect(r.ok && lines(r.text)[0]).toMatch(/another InDesign version or DOM .* Regenerate/);
  });
});

describe("lookup_api: a member", () => {
  it("gives a method whole: signature with every type, its help and supplements, each argument", () => {
    const t = text("TextFrame.move");
    expect(t).toContain("\nTextFrame.move(to?: Unit[2] | Spread | Page | Layer, by?: ");
    expect(t).toContain("\nA method.\n");
    expect(t).toContain("Note: Either the 'to' or 'by' parameter is required");
    expect(t).toContain("\nArguments:\n  to?: Unit[2] | Spread | Page | Layer — The new location");
  });

  it("gives defaults, and says what CC3 corrected", () => {
    const t = text("TextFrame.resize");
    expect(t).toContain("resizeIndividually?: Boolean = true");
    expect(t).toContain("from: Location — ");
    expect(t).toContain("Corrected by Command Console III: ");
  });

  it("gives every type of a long union, never a summary", () => {
    const t = text("TextFrame.parent");
    expect(t).toMatch(/^TextFrame\.parent: Snippet \| .* \| PlaceGun$/m);
    expect(t).not.toMatch(/any of \d+ types/);
    expect(t).toContain("\nA read-only property.\n");
  });

  it("gives an enum value with its number", () => {
    expect(text("Justification.CENTER_ALIGN")).toContain(
      "Justification.CENTER_ALIGN = 1667591796 ('cent') (an enum value of Justification)",
    );
  });

  it("falls back to the search for a member the class lacks (negative)", () => {
    expect(text("TextFrame.noSuchMember")).toContain(
      'TextFrame has no member "noSuchMember". Look up "TextFrame" for its members.',
    );
    expect(text("TextFrame.contnt")).toContain(
      '"TextFrame.contnt" is not a member; the closest matches:',
    );
  });
});

describe("lookup_api: a search", () => {
  it("is the Inspector's jump search, classes and members, one line each", () => {
    const t = text("baseline");
    expect(t).toContain('Matches for "baseline", best first:');
    expect(t).toContain("\n  BaselineFrameGridOption (class) — Baseline frame grid options.\n");
    expect(t).toMatch(
      /\n {2}TextFrame\.baselineFrameGridOptions: BaselineFrameGridOption \[readonly\]/,
    );
  });

  it("takes type: and help:", () => {
    expect(text("type:Page")).toContain("TextFrame.parentPage: Page | null [readonly]");
    expect(text("help:anchored")).toContain("TextFrame.anchoredObjectSettings");
  });

  it("pages the hits", () => {
    const first = text("baseline", { limit: 2 });
    expect(lines(first).filter((l) => l.startsWith("  "))).toHaveLength(2);
    expect(first).toContain("Matches 1–2; for more, pass offset: 2.");
    const second = text("baseline", { offset: 2, limit: 2 });
    expect(lines(second).filter((l) => l.startsWith("  "))[0]).not.toBe(
      lines(first).filter((l) => l.startsWith("  "))[0],
    );
  });

  it("says when nothing matches, and how to search (negative)", () => {
    expect(text("zzqqxx")).toContain('Nothing matches "zzqqxx". Try part of a name');
  });
});

describe("lookup_api without a dictionary (negative)", () => {
  const fails = (s: LookupSource) => {
    const r = lookupApi(s, { query: "TextFrame" });
    expect(r.ok).toBe(false);
    return r.ok ? "" : r.message;
  };

  it("says the dictionary is being generated, with its progress", () => {
    expect(
      fails({
        dictionary: null,
        status: { state: "generating", done: 50, total: 1100 },
        readError: null,
      }),
    ).toMatch(/generating .* \(50 of 1100 classes\)/);
  });

  it("says it is being checked, has failed, could not be read, or is not loaded yet", () => {
    expect(fails({ dictionary: null, status: { state: "checking" }, readError: null })).toMatch(
      /checking/,
    );
    expect(
      fails({ dictionary: null, status: { state: "failed", message: "boom" }, readError: null }),
    ).toMatch(/could not be read: boom/);
    expect(fails({ dictionary: null, status: READY, readError: "unreadable" })).toBe("unreadable");
    expect(fails({ dictionary: null, status: READY, readError: null })).toMatch(/loading/);
    expect(fails({ dictionary: null, status: null, readError: null })).toMatch(/not loaded/);
  });
});

describe("lookup_api keeps a page under the helper's cut (review r-mvagw1i2)", () => {
  // TextFrame with every property's help 3,000 characters long: 132 of them pass PAGE_TEXT_MAX.
  const long = {
    ...dictionary,
    classes: dictionary.classes.map((c) =>
      c.name === "TextFrame"
        ? { ...c, properties: c.properties.map((p) => ({ ...p, help: "x".repeat(3000) })) }
        : c,
    ),
  };
  const page = (offset: number) => {
    const r = lookupApi({ ...src, dictionary: long }, { query: "TextFrame", offset, limit: 500 });
    if (!r.ok) throw new Error(r.message);
    return r.text;
  };

  it("ends the page early and says where the next starts, so no member is skipped", () => {
    const first = page(0);
    expect(first.length).toBeLessThan(PAGE_TEXT_MAX + 5_000);
    const next = Number(/For more, pass offset: (\d+)\./.exec(first)?.[1]);
    expect(next).toBeGreaterThan(10);
    expect(next).toBeLessThan(132);
    const shown = (t: string) => lines(t).filter((l) => /^ {2}\w+[:(]/.test(l)).length;
    expect(shown(first)).toBe(next);
    expect(page(next)).toContain(`Members ${next + 1}–`);
  });
});
