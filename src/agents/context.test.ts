import { describe, expect, it } from "vite-plus/test";
import { AGENT_SELECTION_MAX, documentSpecifier, getContext } from "./context";

/**
 * With no document `app.selection` and `app.activeDocument` throw, text has no id but a specifier,
 * an unsaved document's fullName throws, a saved one's is a Promise of an entry.
 */

const settings = { undoPerCommand: false, transpileBypass: true };
const noDocuments = () => {
  throw new Error("No documents are open.");
};

const enumerator = (name: string) => ({ toString: () => name });

function doc(over: Record<string, unknown> = {}) {
  const d: Record<string, unknown> = {
    isValid: true,
    name: "Untitled-1",
    saved: false,
    modified: true,
    pages: { length: 2 },
    id: 1,
    // As UXP gives it for app.documents.item(0): positional.
    toSpecifier: () => "/document[0]",
    get fullName(): unknown {
      throw new Error("Unsaved documents have no full name.");
    },
    viewPreferences: {
      horizontalMeasurementUnits: enumerator("POINTS"),
      verticalMeasurementUnits: enumerator("MILLIMETERS"),
    },
    equals(other: unknown) {
      return other === d;
    },
    ...over,
  };
  return d;
}

function app(docs: Record<string, unknown>[], selection: () => unknown = () => []) {
  return {
    version: "21.6.0.57",
    locale: enumerator("ENGLISH_LOCALE"),
    documents: { length: docs.length, item: (i: number) => docs[i] },
    get selection() {
      if (docs.length === 0) return noDocuments();
      return selection();
    },
    get activeDocument() {
      if (docs.length === 0) return noDocuments();
      return docs[0];
    },
  };
}

describe("getContext", () => {
  it("with no document: no selection or activeDocument read, units null", async () => {
    const ctx = await getContext(app([]), settings, "1.2.3");
    expect(ctx).toEqual({
      indesign: { year: 2026, version: "21.6.0.57", locale: "ENGLISH_LOCALE" },
      cc3: { version: "1.2.3", undoPerCommand: false, transpileBypass: true },
      documents: [],
      selection: { total: 0, items: [] },
      units: null,
    });
  });

  it("an unsaved document has no path; the active one is marked", async () => {
    const d1 = doc();
    const d2 = doc({ name: "Other", id: 2, toSpecifier: () => "/document[1]" });
    const ctx = await getContext(app([d1, d2]), settings, "1");
    expect(ctx.documents).toEqual([
      {
        specifier: "/document[@id=1]",
        name: "Untitled-1",
        active: true,
        saved: false,
        modified: true,
        path: null,
        pages: 2,
        hidden: false,
      },
      expect.objectContaining({ name: "Other", active: false, hidden: false }),
    ]);
    expect(ctx.units).toEqual({ horizontal: "POINTS", vertical: "MILLIMETERS" });
  });

  it("a document without a layout window is marked hidden", async () => {
    const shown = doc();
    const copy = doc({
      name: "cc3-sandbox-1.indd",
      id: 2,
      layoutWindows: { length: 0 },
    });
    const ctx = await getContext(app([shown, copy]), settings, "1");
    expect(ctx.documents.map((d) => [d.name, d.active, d.hidden])).toEqual([
      ["Untitled-1", true, false],
      ["cc3-sandbox-1.indd", false, true],
    ]);
  });

  it("with only a hidden copy open, none is active; an unreadable window count is not hidden (negative)", async () => {
    const copy = doc({ layoutWindows: { length: 0 } });
    const only = app([copy]);
    // App.activeDocument throws with only windowless documents open.
    Object.defineProperty(only, "activeDocument", { get: noDocuments });
    const ctx = await getContext(only, settings, "1");
    expect(ctx.documents).toEqual([expect.objectContaining({ active: false, hidden: true })]);
    expect(ctx.units).toBeNull();
    const throwing = doc();
    Object.defineProperty(throwing, "layoutWindows", {
      get() {
        throw new Error("Object is invalid");
      },
    });
    const odd = [throwing, doc({ layoutWindows: { length: -1 } }), doc({ layoutWindows: null })];
    for (const d of odd)
      expect((await getContext(app([d]), settings, "1")).documents[0]!.hidden).toBe(false);
  });

  it("a saved document's path is the entry's nativePath, never its name", async () => {
    const d = doc({
      saved: true,
      modified: false,
      name: "a.indd",
      fullName: Promise.resolve({ name: "C:\\work\\a.indd", nativePath: "C:\\work\\a.indd" }),
    });
    const ctx = await getContext(app([d]), settings, "1");
    expect(ctx.documents[0]).toMatchObject({ saved: true, path: "C:\\work\\a.indd" });
  });

  it("a fullName that rejects or has no nativePath is a null path", async () => {
    const rejecting = doc({ saved: true, fullName: Promise.reject(new Error("gone")) });
    const bare = doc({ saved: true, fullName: Promise.resolve({ name: "a.indd" }) });
    for (const d of [rejecting, bare])
      expect((await getContext(app([d]), settings, "1")).documents[0]!.path).toBeNull();
  });

  it("lists selection items by specifier; invalid and throwing ones are counted, not listed", async () => {
    const frame = {
      isValid: true,
      constructorName: "TextFrame",
      toSpecifier: () => "/document[@id=1]//text-frame[@id=5]",
    };
    const word = {
      isValid: true,
      constructorName: "Word",
      id: undefined,
      toSpecifier: () => "(/document[@id=1]//story[@id=3]/character[6] to …)",
    };
    const invalid = { isValid: false, constructorName: "Oval", toSpecifier: () => "x" };
    const throwing = {
      isValid: true,
      constructorName: "Rectangle",
      toSpecifier: () => {
        throw new Error("Object is invalid");
      },
    };
    const ctx = await getContext(
      app([doc()], () => [frame, invalid, word, throwing, null]),
      settings,
      "1",
    );
    expect(ctx.selection).toEqual({
      total: 5,
      items: [
        { constructorName: "TextFrame", specifier: "/document[@id=1]//text-frame[@id=5]" },
        {
          constructorName: "Word",
          specifier: "(/document[@id=1]//story[@id=3]/character[6] to …)",
        },
      ],
    });
  });

  it(`lists at most ${AGENT_SELECTION_MAX} items, counting all`, async () => {
    const items = Array.from({ length: AGENT_SELECTION_MAX + 7 }, (_, i) => ({
      isValid: true,
      constructorName: "Rectangle",
      toSpecifier: () => `/document[@id=1]//rectangle[@id=${i}]`,
    }));
    const ctx = await getContext(
      app([doc()], () => items),
      settings,
      "1",
    );
    expect(ctx.selection.total).toBe(AGENT_SELECTION_MAX + 7);
    expect(ctx.selection.items).toHaveLength(AGENT_SELECTION_MAX);
  });

  it("a selection that throws or is not a list is empty", async () => {
    for (const sel of [
      () => {
        throw new Error("boom");
      },
      () => "nope",
    ])
      expect((await getContext(app([doc()], sel), settings, "1")).selection).toEqual({
        total: 0,
        items: [],
      });
  });

  it("no viewPreferences: units null", async () => {
    const d = doc({ viewPreferences: undefined });
    expect((await getContext(app([d]), settings, "1")).units).toBeNull();
  });

  it("an invalid document is left out; a garbage app gives an empty context", async () => {
    const ctx = await getContext(app([doc({ isValid: false }), doc()]), settings, "1");
    expect(ctx.documents).toHaveLength(1);
    const garbage = await getContext({ version: 7, documents: null }, settings, "1");
    expect(garbage.indesign).toEqual({ year: null, version: "", locale: null });
    expect(garbage.documents).toEqual([]);
  });
});

describe("a document's specifier", () => {
  it("is built from its id, never its position", async () => {
    const back = doc({ name: "back", id: 7, toSpecifier: () => "/document[1]" });
    const front = doc({ name: "front", id: 12, toSpecifier: () => "/document[0]" });
    const ctx = await getContext(app([front, back]), settings, "1");
    expect(ctx.documents.map((d) => d.specifier)).toEqual([
      "/document[@id=12]",
      "/document[@id=7]",
    ]);
    expect(documentSpecifier(1)).toBe("/document[@id=1]");
  });

  it("an id that is not a whole number from 1 gives null, not the positional form (negative)", async () => {
    for (const id of [undefined, null, 0, -3, 1.5, NaN, Infinity, "7", 2 ** 53, {}])
      expect(documentSpecifier(id)).toBeNull();
    const throwing = doc();
    Object.defineProperty(throwing, "id", {
      get() {
        throw new Error("Object is invalid");
      },
    });
    const ctx = await getContext(app([throwing, doc({ id: "3" })]), settings, "1");
    expect(ctx.documents.map((d) => d.specifier)).toEqual([null, null]);
  });
});
