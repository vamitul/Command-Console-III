import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, renderHook, waitFor } from "@testing-library/react";
import { DICTIONARY_FORMAT, type Dictionary } from "../../../types/dictionary";
import { DICTIONARY_UNREADABLE, FETCH_TIMEOUT_MS, useDictionary } from "./useDictionary";
import { parseDictionary } from "../utils/dictionary";

function fromHost(action: string, payload: unknown) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { action, payload } }));
  });
}

const HASH = "00000abc";
const dict = (hash = HASH): Dictionary => ({
  format: DICTIONARY_FORMAT,
  app: { name: "Adobe InDesign", version: "21.6.0.57" },
  classListHash: hash,
  toc: [],
  failed: [],
  classes: [
    {
      name: "Page",
      kind: "class",
      help: "A page.",
      properties: [],
      methods: [],
      staticProperties: [],
      staticMethods: [],
      relations: { subclasses: [], returnedBy: [], memberOf: [] },
    },
  ],
});
const ready = (url: string | null = "file:///d.json?h=1", hash = HASH) => ({
  state: "ready",
  url,
  appVersion: "21.6.0.57",
  domName: "21.4",
  domTime: "9-7-2026 19:29:54",
  classListHash: hash,
  classes: 1,
  stale: false,
});

let sent: Array<{ action: string; payload: unknown }>;
const sentOf = (action: string) => sent.filter((m) => m.action === action).map((m) => m.payload);

beforeEach(() => {
  sent = [];
  (window as any).uxpHost = { postMessage: (m: any) => sent.push(m) };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  delete (window as any).uxpHost;
  vi.restoreAllMocks();
});

describe("parseDictionary", () => {
  it("reads the dictionary the host announced", () => {
    expect(parseDictionary(JSON.stringify(dict()), HASH)?.classes[0].name).toBe("Page");
  });

  it.for([
    ["a truncated file", JSON.stringify(dict()).slice(0, 40)],
    ["another class list", JSON.stringify(dict("ffff"))],
    ["another format", JSON.stringify({ ...dict(), format: 99 })],
    ["no classes", JSON.stringify({ ...dict(), classes: "x" })],
    [
      "a class with no member lists",
      JSON.stringify({ ...dict(), classes: [{ name: "A", kind: "class" }] }),
    ],
    ["null", "null"],
  ])("refuses %s (negative)", ([, text]) => {
    expect(parseDictionary(text, HASH)).toBeNull();
  });

  // What the Inspector and the enum guesses read is checked, so a damaged cache is
  // refused (and rebuilt) instead of throwing in render.
  const type = { union: [{ kind: "primitive", name: "String" }] };
  const withClass = (cls: Record<string, unknown>) =>
    JSON.stringify({ ...dict(), classes: [{ ...dict().classes[0], ...cls }] });
  const member = { name: "label", access: "read-write", type };

  it("reads members, arguments and corrections that carry their types", () => {
    const text = withClass({
      properties: [
        { ...member, corrected: { why: "w", help: {}, type: { ...type, accepts: [] } } },
      ],
      methods: [{ ...member, name: "move", arguments: [{ name: "to", optional: false, type }] }],
    });
    expect(parseDictionary(text, HASH)?.classes[0].methods[0].name).toBe("move");
  });

  it.for([
    ["relations without memberOf", { relations: { subclasses: [], returnedBy: [] } }],
    [
      "relations whose returnedBy is not a list",
      { relations: { subclasses: [], returnedBy: {}, memberOf: [] } },
    ],
    ["a member without a type", { properties: [{ name: "label", access: "read-write" }] }],
    ["a member whose type has no union", { properties: [{ ...member, type: {} }] }],
    [
      "a type whose accepts is not a list",
      { properties: [{ ...member, type: { ...type, accepts: 1 } }] },
    ],
    ["an argument without a type", { methods: [{ ...member, arguments: [{ name: "to" }] }] }],
    ["a correction without a type", { properties: [{ ...member, corrected: { why: "w" } }] }],
  ] as const)("refuses %s (negative)", ([, cls]) => {
    expect(parseDictionary(withClass(cls), HASH)).toBeNull();
  });
});

describe("useDictionary", () => {
  it("follows the status, and on ready fetches the file and keeps the dictionary", async () => {
    const fetchText = vi.fn(async () => JSON.stringify(dict()));
    const { result } = renderHook(() => useDictionary(fetchText));
    fromHost("DICTIONARY_STATUS", { state: "generating", done: 50, total: 1100 });
    expect(result.current.status).toEqual({ state: "generating", done: 50, total: 1100 });
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(result.current.dictionary?.classes).toHaveLength(1));
    expect(fetchText).toHaveBeenCalledWith("file:///d.json?h=1");
    expect(sentOf("DICTIONARY_DATA_REQUEST")).toEqual([]);
  });

  it("keeps the dictionary with CC3's corrections applied", async () => {
    const d = dict();
    d.classes[0].properties.push({
      name: "appliedMaster",
      access: "readwrite",
      help: "The master spread applied to the Page.",
      type: {
        declared: "MasterSpread",
        isArray: false,
        union: [{ name: "MasterSpread", isArray: false, kind: "class" }],
        inferred: "declared",
      },
    });
    const { result } = renderHook(() => useDictionary(async () => JSON.stringify(d)));
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(result.current.dictionary).not.toBeNull());
    const m = result.current.dictionary!.classes[0].properties[0];
    expect(m.type.union.map((r) => r.name)).toEqual(["MasterSpread", "null"]);
    expect(m.corrected?.type.union.map((r) => r.name)).toEqual(["MasterSpread"]);
  });

  it("asks over the bridge when the fetch fails, and takes the bridge's copy", async () => {
    const fetchText = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const { result } = renderHook(() => useDictionary(fetchText));
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(sentOf("DICTIONARY_DATA_REQUEST")).toHaveLength(1));
    fromHost("DICTIONARY_DATA", { text: JSON.stringify(dict()) });
    expect(result.current.dictionary?.classListHash).toBe(HASH);
  });

  it("asks over the bridge at once when the host names no file", () => {
    const fetchText = vi.fn();
    renderHook(() => useDictionary(fetchText));
    fromHost("DICTIONARY_STATUS", ready(null));
    expect(fetchText).not.toHaveBeenCalled();
    expect(sentOf("DICTIONARY_DATA_REQUEST")).toHaveLength(1);
  });

  it("a dictionary that does not parse is rebuilt once, then reported, never looped (negative)", async () => {
    const fetchText = vi.fn(async () => "{ truncated");
    const { result } = renderHook(() => useDictionary(fetchText));
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(sentOf("DICTIONARY_REQUEST")).toEqual([{ action: "regenerate" }]));
    // The rebuilt one, same class list, is fetched again — and is broken again.
    fromHost("DICTIONARY_STATUS", { state: "generating", done: 0, total: 1 });
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(result.current.readError).toBe(DICTIONARY_UNREADABLE));
    expect(fetchText).toHaveBeenCalledTimes(2);
    expect(sentOf("DICTIONARY_REQUEST")).toHaveLength(1);
  });

  it("a generation in between makes the same class list's ready fetch again (review r-muyklxin)", async () => {
    const fetchText = vi.fn(async () => JSON.stringify(dict()));
    const { result } = renderHook(() => useDictionary(fetchText));
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(result.current.dictionary).not.toBeNull());
    fromHost("DICTIONARY_STATUS", { state: "generating", done: 0, total: 1 });
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(fetchText).toHaveBeenCalledTimes(2));
  });

  it("a good read restores the one automatic rebuild for a later dictionary", async () => {
    let text = "{ broken";
    const fetchText = vi.fn(async () => text);
    const { result } = renderHook(() => useDictionary(fetchText));
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(sentOf("DICTIONARY_REQUEST")).toHaveLength(1));
    text = JSON.stringify(dict());
    fromHost("DICTIONARY_STATUS", { state: "generating", done: 0, total: 1 });
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(result.current.dictionary).not.toBeNull());
    // Months later a new dictionary is broken: it is rebuilt once again, not reported at once.
    text = "{ broken";
    fromHost("DICTIONARY_STATUS", { state: "generating", done: 0, total: 1 });
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(sentOf("DICTIONARY_REQUEST")).toHaveLength(2));
    expect(result.current.readError).toBeNull();
  });

  it("a fetch that never answers takes the bridge after the timeout (review r-muyklxin)", async () => {
    vi.useFakeTimers();
    try {
      const fetchText = vi.fn(() => new Promise<string>(() => {}));
      renderHook(() => useDictionary(fetchText));
      fromHost("DICTIONARY_STATUS", ready());
      expect(sentOf("DICTIONARY_DATA_REQUEST")).toEqual([]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS + 1);
      });
      expect(sentOf("DICTIONARY_DATA_REQUEST")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a repeated ready for the same dictionary fetches nothing again", async () => {
    const fetchText = vi.fn(async () => JSON.stringify(dict()));
    const { result } = renderHook(() => useDictionary(fetchText));
    fromHost("DICTIONARY_STATUS", ready());
    await waitFor(() => expect(result.current.dictionary).not.toBeNull());
    fromHost("DICTIONARY_STATUS", ready());
    expect(fetchText).toHaveBeenCalledTimes(1);
    expect(result.current.dictionary).not.toBeNull();
  });

  it("drops a late answer for a dictionary no longer announced (negative)", async () => {
    let release: (t: string) => void = () => {};
    const fetchText = vi.fn(
      (url: string) =>
        new Promise<string>((r) => {
          if (url.includes("old")) release = r;
          else r(JSON.stringify(dict("bbbb")));
        }),
    );
    const { result } = renderHook(() => useDictionary(fetchText));
    fromHost("DICTIONARY_STATUS", ready("file:///old.json", HASH));
    fromHost("DICTIONARY_STATUS", ready("file:///new.json", "bbbb"));
    await waitFor(() => expect(result.current.dictionary?.classListHash).toBe("bbbb"));
    await act(async () => release(JSON.stringify(dict())));
    expect(result.current.dictionary?.classListHash).toBe("bbbb");
  });

  it.for([null, "ready", { state: "ready" }, { state: "generating", done: 5, total: 2 }])(
    "ignores a malformed DICTIONARY_STATUS (%j) without crashing (negative)",
    (payload) => {
      const { result } = renderHook(() => useDictionary(vi.fn()));
      fromHost("DICTIONARY_STATUS", payload);
      expect(result.current.status).toBeNull();
    },
  );

  it("ignores a malformed DICTIONARY_DATA, and one nobody asked for (negative)", () => {
    const { result } = renderHook(() => useDictionary(vi.fn()));
    fromHost("DICTIONARY_DATA", { text: JSON.stringify(dict()) });
    fromHost("DICTIONARY_DATA", { text: 5 });
    expect(result.current.dictionary).toBeNull();
  });

  it("retry and regenerate ask the host", () => {
    const { result } = renderHook(() => useDictionary(vi.fn()));
    act(() => result.current.retry());
    act(() => result.current.regenerate());
    expect(sentOf("DICTIONARY_REQUEST")).toEqual([{ action: "retry" }, { action: "regenerate" }]);
  });
});
