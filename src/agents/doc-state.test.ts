import { describe, expect, it } from "vite-plus/test";
import { changedBetween, documentsState } from "./doc-state";

type Doc = { id: number; undoHistory: unknown; modified: boolean; isValid?: boolean };
const appOf = (docs: unknown[]) => ({
  documents: { length: docs.length, item: (i: number) => docs[i] },
});
const doc = (over: Partial<Doc> = {}): Doc => ({
  id: 1,
  undoHistory: ["Add New Item"],
  modified: false,
  ...over,
});

describe("documentsState", () => {
  it("is the same for the same documents, whatever order they are listed in", () => {
    const a = doc();
    const b = doc({ id: 2, undoHistory: [] });
    expect(documentsState(appOf([a, b]))).toBe(documentsState(appOf([b, a])));
    expect(documentsState(appOf([]))).toBe("");
  });

  it("differs when a step is added, the newest step differs, the flag flips, or a document opens", () => {
    const base = documentsState(appOf([doc()]));
    for (const changed of [
      [doc({ undoHistory: ["Agent: x", "Add New Item"] })],
      [doc({ undoHistory: ["Agent: x"] })],
      [doc({ modified: true })],
      [doc(), doc({ id: 2 })],
      [],
    ])
      expect(documentsState(appOf(changed))).not.toBe(base);
  });

  it("is null when a document cannot be read (negative)", () => {
    expect(documentsState(appOf([doc({ isValid: false })]))).toBeNull();
    expect(documentsState(appOf([doc({ undoHistory: "x" })]))).toBeNull();
    expect(documentsState(appOf([null]))).toBeNull();
    const throwing = {
      documents: {
        length: 1,
        item: () => {
          throw new Error("No documents are open");
        },
      },
    };
    expect(documentsState(throwing)).toBeNull();
    expect(documentsState({ documents: { length: Number.NaN, item: () => doc() } })).toBeNull();
  });
});

describe("changedBetween", () => {
  it("compares two known states; unknown when either is null (negative)", () => {
    expect(changedBetween("a", "b")).toBe(true);
    expect(changedBetween("a", "a")).toBe(false);
    expect(changedBetween(null, "a")).toBeUndefined();
    expect(changedBetween("a", null)).toBeUndefined();
  });
});
