import { describe, expect, it } from "vite-plus/test";
import { fixProse, helpFields, splitHelp, tidyHelp } from "./help";

describe("splitHelp", () => {
  it("splits a note from the description, which keeps its full stop", () => {
    expect(
      splitHelp(
        "Places XML content into the specified object. Note: Replaces any existing content.",
      ),
    ).toEqual({
      body: "Places XML content into the specified object.",
      supplements: [{ kind: "note", label: "Note", text: "Replaces any existing content." }],
    });
  });

  it("splits a note with no space after the full stop, and capitalises it", () => {
    expect(splitHelp("All corners of non-rectangular shapes.Note: corner option differs.")).toEqual(
      {
        body: "All corners of non-rectangular shapes.",
        supplements: [{ kind: "note", label: "Note", text: "Corner option differs." }],
      },
    );
  });

  it("splits every type clause, in order, and a note before them", () => {
    const s = splitHelp(
      "The inks to mix. Note: Must contain two inks. Can accept: Array of Inks or MixedInkGroup. Can also accept: String.",
    );
    expect(s.body).toBe("The inks to mix.");
    expect(s.supplements.map((x) => [x.kind, x.label, x.text])).toEqual([
      ["note", "Note", "Must contain two inks."],
      ["types", "Can accept", "Array of Inks or MixedInkGroup."],
      ["types", "Can also accept", "String."],
    ]);
  });

  it("keeps (Optional), labels a range and a limit, keeps a bare parenthetical", () => {
    expect(splitHelp("The number of sides. (Range: 3 to 100) (Optional)")).toEqual({
      body: "The number of sides.",
      supplements: [
        { kind: "aside", label: "Range", text: "3 to 100" },
        { kind: "optional", text: "(Optional)" },
      ],
    });
    expect(splitHelp("The location. Can accept: Page. (Optional)").supplements).toEqual([
      { kind: "types", label: "Can accept", text: "Page." },
      { kind: "optional", text: "(Optional)" },
    ]);
    expect(splitHelp("Title of the endnotes. (Limit: 0 to 100 characters)").supplements).toEqual([
      { kind: "aside", label: "Limit", text: "0 to 100 characters" },
    ]);
    expect(
      splitHelp("The percent of tint. (To specify a tint percent, use 0 to 100; -1 inherits.)")
        .supplements,
    ).toEqual([{ kind: "aside", text: "To specify a tint percent, use 0 to 100; -1 inherits." }]);
  });

  it("a range's closing full stop is dropped; words after it are an aside of their own", () => {
    expect(splitHelp("The level. (Range: 1 to 5).").supplements).toEqual([
      { kind: "aside", label: "Range", text: "1 to 5" },
    ]);
    expect(
      splitHelp("The ruler. (Range: 4 to 256) Valid only when units is custom.").supplements,
    ).toEqual([
      { kind: "aside", label: "Range", text: "4 to 256" },
      { kind: "aside", text: "Valid only when units is custom." },
    ]);
  });

  it("a note after a range starts its own supplement", () => {
    const s = splitHelp("The degree. (Range: 0 to 100) Note: 0% makes a neutral trap.");
    expect(s.supplements.map((x) => x.kind)).toEqual(["aside", "note"]);
    expect(s.supplements[1].text).toBe("0% makes a neutral trap.");
  });

  it("splits grammars, the plural note and a deprecation's original description", () => {
    expect(
      splitHelp(
        "Deprecated: Use contentPlace method. Original Description: Create a linked story.",
      ),
    ).toEqual({
      body: "Deprecated: Use contentPlace method.",
      supplements: [
        { kind: "original", label: "Original Description", text: "Create a linked story." },
      ],
    });
    expect(
      splitHelp(
        "The transform origin. Legal specifications: anchor | {x,y}. Legal dimensions specifications: {x, y}",
      ).supplements,
    ).toEqual([
      { kind: "grammar", label: "Legal specifications", text: "anchor | {x,y}." },
      { kind: "grammar", label: "Legal dimensions specifications", text: "{x, y}" },
    ]);
    expect(splitHelp("Text. Notes: one; two.").supplements).toEqual([
      { kind: "note", label: "Notes", text: "One; two." },
    ]);
  });

  it("a help made of a clause alone has an empty description", () => {
    expect(splitHelp("Can return: Story or PageItem.")).toEqual({
      body: "",
      supplements: [{ kind: "types", label: "Can return", text: "Story or PageItem." }],
    });
  });

  it("leaves a label inside a sentence, a parenthetical mid-sentence, and an enum's prefix", () => {
    for (const help of [
      "Applies the Note: object to the story.",
      "The parent of the Assignment (a Document).",
      "The size (as a percentage) to which to enlarge the view.",
      "Germany: German postal codes.",
    ]) {
      expect(splitHelp(help)).toEqual({ body: help, supplements: [] });
    }
    expect(splitHelp("The width. Can return: Long Integer (Range: 1 to 5).").supplements).toEqual([
      { kind: "types", label: "Can return", text: "Long Integer (Range: 1 to 5)." },
    ]);
  });

  it("an empty help is empty", () => {
    expect(splitHelp("")).toEqual({ body: "", supplements: [] });
    expect(splitHelp("   ")).toEqual({ body: "", supplements: [] });
  });
});

describe("tidyHelp", () => {
  it("trims, collapses spaces, removes a space before punctuation and a stray `. .`", () => {
    expect(tidyHelp("  The fill of the PageItem. . Can  also accept : x ")).toBe(
      "The fill of the PageItem. Can also accept : x",
    );
    expect(tidyHelp("Swatch to apply on the QR Code Graphic . Can accept: Swatch")).toBe(
      "Swatch to apply on the QR Code Graphic. Can accept: Swatch",
    );
    expect(tidyHelp("A , B")).toBe("A, B");
  });

  it("removes the doubled words the dictionary has, and keeps `Long Long`", () => {
    expect(tidyHelp("Justifies text text and centres the the last line.")).toBe(
      "Justifies text and centres the last line.",
    );
    expect(tidyHelp("Valid only when when wrap is on; not not visible; menu and and field.")).toBe(
      "Valid only when wrap is on; not visible; menu and field.",
    );
    expect(tidyHelp("Two up cover page page layout.")).toBe("Two up cover page layout.");
    expect(tidyHelp("Can accept: Long Integer, Long Long Integer.")).toBe(
      "Can accept: Long Integer, Long Long Integer.",
    );
    expect(tidyHelp("A bye bye message.")).toBe("A bye bye message.");
  });

  it("keeps line breaks and never touches a number or an ellipsis", () => {
    expect(tidyHelp("Export it.\r\n\r\nNote: see exportMiniFolio.")).toBe(
      "Export it.\n\nNote: see exportMiniFolio.",
    );
    expect(tidyHelp("cm: 0 to .2822; and so on...")).toBe("cm: 0 to .2822; and so on...");
  });
});

describe("fixProse", () => {
  it("adds a missing full stop, after a closing bracket too", () => {
    expect(fixProse("Initial values for the placed object(s)")).toBe(
      "Initial values for the placed object(s).",
    );
    expect(fixProse("Rotate the list (i.e., move the front item to end)")).toBe(
      "Rotate the list (i.e., move the front item to end).",
    );
    expect(fixProse("In the format [y1, x1]")).toBe("In the format [y1, x1].");
  });

  it("makes a trailing comma a full stop and drops a stray closing bracket", () => {
    expect(fixProse("If true, displays change bars,")).toBe("If true, displays change bars.");
    expect(fixProse("The cumulative ink cannot exceed 100.)")).toBe(
      "The cumulative ink cannot exceed 100.",
    );
    expect(fixProse("The ink (one or more.)")).toBe("The ink (one or more.).");
  });

  it("capitalises a lowercase first word, never a name", () => {
    expect(fixProse("source color value")).toBe("Source color value.");
    expect(fixProse("left-edge binding.")).toBe("Left-edge binding.");
    expect(fixProse("iOS only.")).toBe("iOS only.");
    expect(fixProse("en_KoreanLocale: Korean.")).toBe("en_KoreanLocale: Korean.");
  });

  it("leaves finished prose and an empty text alone", () => {
    expect(fixProse("Moves the item. Really!")).toBe("Moves the item. Really!");
    expect(fixProse("")).toBe("");
  });
});

describe("helpFields", () => {
  it("stores supplements only when there are any", () => {
    expect(helpFields("The name")).toEqual({ help: "The name." });
    expect(helpFields("The swatch. Can also accept: String.")).toEqual({
      help: "The swatch.",
      supplements: [{ kind: "types", label: "Can also accept", text: "String." }],
    });
  });
});

describe("(Optional) wherever it ends the help", () => {
  it("is split off with no full stop before it, and never left in the description", () => {
    expect(splitHelp("Initial values for properties of the new Assignment (Optional)")).toEqual({
      body: "Initial values for properties of the new Assignment.",
      supplements: [{ kind: "optional", text: "(Optional)" }],
    });
  });
});

describe("guards from review r-mv6ols2a (none occur in 21.6)", () => {
  it("(Optional) followed by a full stop is still split off", () => {
    expect(splitHelp("The comment. (Optional).").supplements).toEqual([
      { kind: "optional", text: "(Optional)" },
    ]);
  });

  it("a word repeated across a line break is kept, with the break", () => {
    expect(tidyHelp("It ends with the\nthe next line.")).toBe("It ends with the\nthe next line.");
  });
});
