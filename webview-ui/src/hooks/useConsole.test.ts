import { describe, expect, it, vi } from "vite-plus/test";
import {
  capEntriesOldestFirst,
  filterEntriesForDisplay,
  parseClsScope,
  updateEntryFromTail,
} from "./console-entries";
import type { ConsoleEntry } from "../../../types/messages";

function entry(engine: "uxp" | "extendscript", requestId = "r"): ConsoleEntry {
  return { requestId, engine, input: "x", timestamp: 0 };
}

describe("parseClsScope (:cls argument parsing)", () => {
  it("defaults to the active engine when no scope is given", () => {
    expect(parseClsScope("", "extendscript")).toEqual(["extendscript"]);
    expect(parseClsScope("", "uxp")).toEqual(["uxp"]);
  });

  it("clears both engines for 'all'", () => {
    expect(parseClsScope("all", "extendscript")).toEqual(["uxp", "extendscript"]);
  });

  it("accepts an explicit engine regardless of which one is active", () => {
    expect(parseClsScope("uxp", "extendscript")).toEqual(["uxp"]);
    expect(parseClsScope("es", "uxp")).toEqual(["extendscript"]);
    expect(parseClsScope("extendscript", "uxp")).toEqual(["extendscript"]);
  });

  it("returns null for an unrecognized scope, never a guess", () => {
    expect(parseClsScope("bogus", "uxp")).toBeNull();
    expect(parseClsScope("ES", "uxp")).toBeNull(); // case-sensitive by design
  });
});

describe("filterEntriesForDisplay (view-only display filter)", () => {
  const entries: ConsoleEntry[] = [
    entry("extendscript", "e1"),
    entry("uxp", "u1"),
    entry("extendscript", "e2"),
    { ...entry("uxp", "sys-1"), requestId: "sys-1" },
  ];

  it("returns everything unfiltered when the filter is 'all'", () => {
    expect(filterEntriesForDisplay(entries, "all")).toEqual(entries);
  });

  it("keeps only the matching engine's entries plus system entries", () => {
    const es = filterEntriesForDisplay(entries, "extendscript");
    expect(es.map((e) => e.requestId)).toEqual(["e1", "e2", "sys-1"]);

    const uxp = filterEntriesForDisplay(entries, "uxp");
    expect(uxp.map((e) => e.requestId)).toEqual(["u1", "sys-1"]);
  });

  it("system entries always show regardless of their own engine tag", () => {
    // sys-1 is tagged "uxp".
    const es = filterEntriesForDisplay(entries, "extendscript");
    expect(es.some((e) => e.requestId === "sys-1")).toBe(true);
  });

  it(
    "is a pure function of (entries, displayFilter) — structurally cannot " +
      "touch which engine Enter runs against, since it never receives that value",
    () => {
      // A third parameter would let the active engine into the filter.
      expect(filterEntriesForDisplay.length).toBe(2);
    },
  );
});

describe("capEntriesOldestFirst (client-side history-scale cap)", () => {
  it("leaves a list under the cap untouched, reporting no trim", () => {
    const entries = [entry("extendscript", "a"), entry("uxp", "b")];
    const result = capEntriesOldestFirst(entries, 10);
    expect(result.entries).toBe(entries); // same reference — no unnecessary copy
    expect(result.trimmed).toBe(false);
  });

  it("leaves a list exactly AT the cap untouched", () => {
    const entries = [entry("extendscript", "a"), entry("uxp", "b")];
    const result = capEntriesOldestFirst(entries, 2);
    expect(result.trimmed).toBe(false);
    expect(result.entries).toHaveLength(2);
  });

  it("drops the OLDEST entries first when over the cap, keeping the newest", () => {
    const entries = [
      entry("extendscript", "a"),
      entry("uxp", "b"),
      entry("extendscript", "c"),
      entry("uxp", "d"),
    ];
    const result = capEntriesOldestFirst(entries, 2);
    expect(result.trimmed).toBe(true);
    expect(result.entries.map((e) => e.requestId)).toEqual(["c", "d"]);
  });
});

describe("updateEntryFromTail (CC3-A06 — avoid an O(n) .map() per streamed log line)", () => {
  it("updates the matching entry, searching from the END", () => {
    const entries = [entry("extendscript", "a"), entry("uxp", "b"), entry("extendscript", "c")];
    const result = updateEntryFromTail(entries, "b", (e) => ({ ...e, input: "updated" }));
    expect(result.map((e) => e.input)).toEqual(["x", "updated", "x"]);
  });

  it("only calls the updater ONCE, not once per element (the whole point vs .map())", () => {
    const entries = [entry("extendscript", "a"), entry("uxp", "b"), entry("extendscript", "c")];
    const updater = vi.fn((e) => ({ ...e, input: "hit" }));
    updateEntryFromTail(entries, "a", updater);
    expect(updater).toHaveBeenCalledTimes(1);
  });

  it(
    "finds a match near the end without scanning from the front — the actual perf case " +
      "this exists for: the running command is always near the tail, never the head, " +
      "even in the rare case a trim notice landed after it",
    () => {
      const entries = Array.from({ length: 10_000 }, (_, i) => entry("extendscript", `e${i}`));
      const withTarget = [...entries, entry("uxp", "target")];
      const result = updateEntryFromTail(withTarget, "target", (e) => ({ ...e, input: "found" }));
      expect(result[result.length - 1].input).toBe("found");
      // The other entries keep their references: only the match was replaced.
      expect(result[0]).toBe(withTarget[0]);
      expect(result[5000]).toBe(withTarget[5000]);
    },
  );

  it("returns the SAME array reference when nothing matches — no needless re-render", () => {
    const entries = [entry("extendscript", "a")];
    const result = updateEntryFromTail(entries, "nonexistent", (e) => e);
    expect(result).toBe(entries);
  });
});
