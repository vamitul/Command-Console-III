import { describe, expect, it, vi } from "vite-plus/test";
import type { RawClass, RawList } from "../../types/dictionary";
import { DICTIONARY_FORMAT } from "../../types/dictionary";
import type { DictionaryOutcome } from "../console/run-script";
import { classListHash } from "./assemble";
import {
  DICTIONARY_FILE,
  DICTIONARY_META_FILE,
  createDictionaryStore,
  toMeta,
  toRawList,
  toRawRecord,
  type DictionaryFiles,
  type DictionaryStatus,
} from "./dictionary-store";

const NAMES = ["A", "B", "C", "D", "E"];
const LIST: RawList = {
  appName: "Adobe InDesign",
  appVersion: "21.6.0.57",
  domName: "21.4",
  domTime: "9-7-2026 19:29:54",
  classes: NAMES,
  toc: [],
};
const rec = (n: string): RawClass => ({ n, h: `${n}.`, p: [], m: [], sp: [], sm: [] });

function engine(
  list: unknown = LIST,
  batch = (names: readonly string[]): unknown => names.map(rec),
) {
  const calls: string[][] = [];
  const run = vi.fn(
    async (mode: "list" | "classes", names: readonly string[] = []): Promise<DictionaryOutcome> => {
      calls.push([mode, ...names]);
      return { ok: true, data: mode === "list" ? list : batch(names) };
    },
  );
  return { run, calls };
}

function memoryFiles(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const writes: string[] = [];
  const files: DictionaryFiles = {
    read: (name) => store.get(name) ?? null,
    write: (name, text) => {
      writes.push(name);
      store.set(name, text);
    },
  };
  return { files, store, writes };
}

function setup(
  opts: {
    list?: unknown;
    batch?: (n: readonly string[]) => unknown;
    files?: DictionaryFiles | null;
  } = {},
) {
  const { run, calls } = engine(opts.list, opts.batch);
  const mem = memoryFiles();
  const statuses: DictionaryStatus[] = [];
  const store = createDictionaryStore({
    run,
    files: opts.files === undefined ? mem.files : opts.files,
    onStatus: (s) => statuses.push(s),
    batchSize: 2,
  });
  return { store, run, calls, mem, statuses };
}

const currentMeta = (chars = 10) =>
  JSON.stringify({
    format: DICTIONARY_FORMAT,
    appVersion: "21.6.0.57",
    classListHash: classListHash(NAMES),
    domName: "21.4",
    domTime: "9-7-2026 19:29:54",
    chars,
  });

/** A meta written before CC3-T76: no DOM name or time. */
const legacyMeta = (chars = 10) => {
  const { domName: _n, domTime: _t, ...rest } = JSON.parse(currentMeta(chars));
  return JSON.stringify(rest);
};

describe("generating the dictionary", () => {
  it("lists, then reads the classes in batches, reporting progress up to the total (CC3-F58 defect 10)", async () => {
    const { store, calls, statuses } = setup();
    await store.ensure();
    expect(calls).toEqual([
      ["list"],
      ["classes", "A", "B"],
      ["classes", "C", "D"],
      ["classes", "E"],
    ]);
    expect(
      statuses.map((s) => (s.state === "generating" ? `${s.done}/${s.total}` : s.state)),
    ).toEqual(["checking", "0/5", "2/5", "4/5", "5/5", "ready"]);
    expect(statuses.at(-1)).toMatchObject({ state: "ready", classes: 5, cached: true });
  });

  it("writes the cache with the meta spoiled first and written last", async () => {
    const { store, mem } = setup();
    await store.ensure();
    expect(mem.writes).toEqual([DICTIONARY_META_FILE, DICTIONARY_FILE, DICTIONARY_META_FILE]);
    const text = mem.store.get(DICTIONARY_FILE)!;
    const dict = JSON.parse(text);
    expect(dict.classes.map((c: { name: string }) => c.name)).toEqual(NAMES);
    expect(toMeta(mem.store.get(DICTIONARY_META_FILE)!)).toEqual({
      format: DICTIONARY_FORMAT,
      appVersion: "21.6.0.57",
      classListHash: classListHash(NAMES),
      domName: "21.4",
      domTime: "9-7-2026 19:29:54",
      chars: text.length,
    });
    expect(store.readCache()).toBe(text);
  });

  it("is generating only while the batches run", async () => {
    let seen = false;
    const { store } = setup({
      batch: (names) => {
        seen ||= store.isGenerating();
        return names.map(rec);
      },
    });
    expect(store.isGenerating()).toBe(false);
    await store.ensure();
    expect(seen).toBe(true);
    expect(store.isGenerating()).toBe(false);
  });

  it("returns to the host's event loop after each progress report, so the page sees it", async () => {
    // Without the pause the host sends nothing until the last batch (found in the real panel).
    const order: string[] = [];
    const { run } = engine();
    const store = createDictionaryStore({
      run,
      files: memoryFiles().files,
      onStatus: (s) => order.push(s.state === "generating" ? `report ${s.done}` : s.state),
      batchSize: 2,
      pause: async () => {
        order.push("pause");
      },
    });
    await store.ensure();
    expect(order).toEqual([
      "checking",
      "report 0",
      "pause",
      "report 2",
      "pause",
      "report 4",
      "pause",
      "report 5",
      "pause",
      "ready",
    ]);
  });

  it("waits while a console command holds the engine, then checks (review r-muyklxin)", async () => {
    const { run } = engine();
    let busyAnswers = 2;
    const waits: number[] = [];
    const statuses: DictionaryStatus[] = [];
    const store = createDictionaryStore({
      run: async (mode, names) =>
        mode === "list" && busyAnswers-- > 0
          ? { ok: false, message: "A console command is already running", busy: true }
          : run(mode, names),
      files: memoryFiles().files,
      onStatus: (s) => statuses.push(s),
      busyWait: async () => {
        waits.push(1);
      },
    });
    await store.ensure();
    expect(waits).toHaveLength(2);
    expect(statuses.some((s) => s.state === "failed")).toBe(false);
    expect(statuses.at(-1)).toMatchObject({ state: "ready" });
  });

  it("a failure that is not a busy engine is not waited on (negative)", async () => {
    const waits: number[] = [];
    const statuses: DictionaryStatus[] = [];
    const store = createDictionaryStore({
      run: async () => ({ ok: false, message: "no $.dictionary" }),
      files: null,
      onStatus: (s) => statuses.push(s),
      busyWait: async () => {
        waits.push(1);
      },
    });
    await store.ensure();
    expect(waits).toEqual([]);
    expect(statuses.at(-1)).toEqual({ state: "failed", message: "no $.dictionary" });
  });

  it("a regenerate asked during a plain check runs after it, never dropped (review r-muyklxin)", async () => {
    const { store, calls, mem } = setup();
    mem.store.set(DICTIONARY_FILE, "x".repeat(10));
    mem.store.set(DICTIONARY_META_FILE, currentMeta(10));
    const first = store.ensure();
    const second = store.ensure(true);
    expect(store.isBusy()).toBe(true);
    await Promise.all([first, second]);
    expect(calls.filter((c) => c[0] === "list")).toHaveLength(2);
    expect(calls.filter((c) => c[0] === "classes")).toHaveLength(3);
    expect(store.isBusy()).toBe(false);
  });

  it("joins a second call while one runs", async () => {
    const { store, calls } = setup();
    await Promise.all([store.ensure(), store.ensure()]);
    expect(calls.filter((c) => c[0] === "list")).toHaveLength(1);
  });
});

describe("the cache", () => {
  it("is used when format, version, class list and DOM match: no batch runs", async () => {
    const { store, calls, mem, statuses } = setup();
    mem.store.set(DICTIONARY_FILE, "x".repeat(10));
    mem.store.set(DICTIONARY_META_FILE, currentMeta());
    await store.ensure();
    expect(calls).toEqual([["list"]]);
    expect(statuses.at(-1)).toMatchObject({ state: "ready", classes: 5, stale: false });
  });

  it("a generated cache's meta names the DOM it was read from", async () => {
    const { store, mem } = setup();
    await store.ensure();
    expect(JSON.parse(mem.store.get(DICTIONARY_META_FILE) ?? "")).toMatchObject({
      domName: "21.4",
      domTime: "9-7-2026 19:29:54",
    });
  });

  it.for([
    ["missing", null],
    ["cut short", "x".repeat(9)],
  ] as const)(
    "is rebuilt when the dictionary file is %s under a current meta (review r-muyklxin)",
    async ([, text]) => {
      const { store, calls, mem } = setup();
      if (text !== null) mem.store.set(DICTIONARY_FILE, text);
      mem.store.set(DICTIONARY_META_FILE, currentMeta(10));
      await store.ensure();
      expect(calls.some((c) => c[0] === "classes")).toBe(true);
    },
  );

  it.for([
    ["another InDesign version", { appVersion: "21.5.0.1" }],
    ["another class list (a plugin added)", { classListHash: classListHash([...NAMES, "Plugin"]) }],
    ["another DOM time (a plugin changed members)", { domTime: "8-9-2026 10:00:00" }],
    ["another DOM name", { domName: "21.5" }],
  ] as const)("is served stale for %s, never rebuilt unasked (negative)", async ([, change]) => {
    const { store, calls, mem, statuses } = setup();
    mem.store.set(DICTIONARY_FILE, "x".repeat(10));
    mem.store.set(
      DICTIONARY_META_FILE,
      JSON.stringify({ ...JSON.parse(currentMeta()), ...change }),
    );
    await store.ensure();
    expect(calls).toEqual([["list"]]);
    expect(statuses.at(-1)).toMatchObject({ state: "ready", cached: true, stale: true });
    expect(statuses.some((st) => st.state === "generating")).toBe(false);
  });

  it("a meta from before CC3-T76 that matches the rest gets this DOM, silently and current", async () => {
    const { store, calls, mem, statuses } = setup();
    mem.store.set(DICTIONARY_FILE, "x".repeat(10));
    mem.store.set(DICTIONARY_META_FILE, legacyMeta());
    await store.ensure();
    expect(calls).toEqual([["list"]]);
    expect(statuses.at(-1)).toMatchObject({ state: "ready", stale: false });
    expect(JSON.parse(mem.store.get(DICTIONARY_META_FILE) ?? "")).toEqual(
      JSON.parse(currentMeta()),
    );
  });

  it("a meta from before CC3-T76 for another InDesign is stale and kept as it is (negative)", async () => {
    const { store, mem, statuses } = setup();
    const old = JSON.stringify({ ...JSON.parse(legacyMeta()), appVersion: "21.5.0.1" });
    mem.store.set(DICTIONARY_FILE, "x".repeat(10));
    mem.store.set(DICTIONARY_META_FILE, old);
    await store.ensure();
    expect(statuses.at(-1)).toMatchObject({ state: "ready", stale: true });
    expect(mem.store.get(DICTIONARY_META_FILE)).toBe(old);
  });

  it("a meta that cannot be upgraded still serves the cache (negative)", async () => {
    const mem = memoryFiles({
      [DICTIONARY_FILE]: "x".repeat(10),
      [DICTIONARY_META_FILE]: legacyMeta(),
    });
    const statuses: DictionaryStatus[] = [];
    const store = createDictionaryStore({
      run: engine().run,
      files: {
        read: (name) => mem.files.read(name),
        write: () => {
          throw new Error("read-only");
        },
      },
      onStatus: (st) => statuses.push(st),
    });
    await store.ensure();
    expect(statuses.at(-1)).toMatchObject({ state: "ready", stale: false, cached: true });
  });

  it.for([
    ["another format", { format: DICTIONARY_FORMAT + 1 }],
    ["a spoiled meta (a generation that died)", null],
  ] as const)("is rebuilt for %s (negative)", async ([, change]) => {
    const { store, calls, mem } = setup();
    mem.store.set(
      DICTIONARY_META_FILE,
      change === null ? "{}" : JSON.stringify({ ...JSON.parse(currentMeta()), ...change }),
    );
    await store.ensure();
    expect(calls.some((c) => c[0] === "classes")).toBe(true);
  });

  it.for(["", "not json", "[]", '{"format":1}', "null"])(
    "a meta that does not parse or is incomplete (%j) is rebuilt, never fatal (negative)",
    async (text) => {
      const { store, statuses, mem } = setup();
      mem.store.set(DICTIONARY_META_FILE, text);
      await store.ensure();
      expect(statuses.at(-1)).toMatchObject({ state: "ready" });
    },
  );

  it.for([
    ["current", {}],
    ["stale", { domTime: "8-9-2026 10:00:00" }],
  ] as const)("is rebuilt on request when %s", async ([, change]) => {
    const { store, calls, mem } = setup();
    mem.store.set(DICTIONARY_FILE, "x".repeat(10));
    mem.store.set(
      DICTIONARY_META_FILE,
      JSON.stringify({ ...JSON.parse(currentMeta()), ...change }),
    );
    await store.ensure(true);
    expect(calls.filter((c) => c[0] === "classes")).toHaveLength(3);
  });

  it("readCache refuses a dictionary file whose length the meta does not confirm (negative)", () => {
    const { store, mem } = setup();
    mem.store.set(DICTIONARY_FILE, '{"truncated"');
    mem.store.set(DICTIONARY_META_FILE, currentMeta(9999));
    expect(store.readCache()).toBeNull();
    mem.store.delete(DICTIONARY_META_FILE);
    expect(store.readCache()).toBeNull();
  });

  it("without a data folder, generates every time and serves it from memory", async () => {
    const { store, statuses } = setup({ files: null });
    await store.ensure();
    expect(statuses.at(-1)).toMatchObject({ state: "ready", cached: false });
    expect(JSON.parse(store.readCache()!).classes).toHaveLength(5);
  });

  it("a cache that cannot be written still serves this session from memory (negative)", async () => {
    const files: DictionaryFiles = {
      read: () => null,
      write: () => {
        throw new Error("disk full");
      },
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { store, statuses } = setup({ files });
    await store.ensure();
    expect(statuses.at(-1)).toMatchObject({ state: "ready", cached: false });
    expect(JSON.parse(store.readCache()!).classes).toHaveLength(5);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("failures never lock anything (CC3-F58 defect 8)", () => {
  it("an engine failure on the list reports failed, and a retry works", async () => {
    const { store, run, statuses } = setup();
    run.mockResolvedValueOnce({ ok: false, message: "no $.dictionary" });
    await store.ensure();
    expect(statuses.at(-1)).toEqual({ state: "failed", message: "no $.dictionary" });
    expect(store.isGenerating()).toBe(false);
    await store.ensure();
    expect(statuses.at(-1)).toMatchObject({ state: "ready" });
  });

  it("a failed batch reports failed, writes no cache, and leaves generating off", async () => {
    let n = 0;
    const { store, statuses, mem } = setup({
      batch: (names) => {
        if (++n === 2) throw new Error("doScript: modal dialog is active");
        return names.map(rec);
      },
    });
    await store.ensure();
    expect(statuses.at(-1)).toEqual({
      state: "failed",
      message: "doScript: modal dialog is active",
    });
    expect(mem.writes).toEqual([]);
    expect(store.isGenerating()).toBe(false);
  });

  it.for([
    ["not a list", "nope"],
    ["no classes", { ...LIST, classes: [] }],
    ["a class that is not a name", { ...LIST, classes: ["A", 3] }],
    ["a malformed TOC", { ...LIST, toc: [{ ref: "x" }] }],
  ] as const)("a list answer with %s reports failed (negative)", async ([, list]) => {
    const { store, statuses } = setup({ list });
    await store.ensure();
    expect(statuses.at(-1)).toMatchObject({ state: "failed" });
  });

  it("a batch of the wrong length reports failed (negative)", async () => {
    const { store, statuses } = setup({ batch: () => [rec("A")] });
    await store.ensure();
    expect(statuses.at(-1)).toMatchObject({ state: "failed" });
  });

  it("a malformed or misnamed record becomes that class's failure, not the generation's", async () => {
    const { store, mem } = setup({
      batch: (names) =>
        names.map((n) => (n === "B" ? { n: "B", h: 3 } : n === "D" ? rec("X") : rec(n))),
    });
    await store.ensure();
    const dict = JSON.parse(mem.store.get(DICTIONARY_FILE)!);
    expect(dict.classes.map((c: { name: string }) => c.name)).toEqual(["A", "C", "E"]);
    expect(dict.failed.map((f: { n: string }) => f.n)).toEqual(["B", "D"]);
  });

  it("a status listener that throws does not stop the generation", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { run } = engine();
    const store = createDictionaryStore({
      run,
      files: memoryFiles().files,
      onStatus: () => {
        throw new Error("bridge gone");
      },
    });
    await store.ensure();
    expect(store.status()).toMatchObject({ state: "ready" });
    warn.mockRestore();
  });
});

describe("the engine's answers are checked", () => {
  it("toRawRecord accepts a record and a class error, refuses the rest", () => {
    expect(toRawRecord(rec("A"))).toEqual(rec("A"));
    expect(toRawRecord({ n: "A", err: "boom" })).toEqual({ n: "A", err: "boom" });
    for (const bad of [
      null,
      "A",
      { n: 1 },
      { n: "A" },
      { ...rec("A"), p: "x" },
      { ...rec("A"), p: [{ n: "x", h: "", k: "sideways", t: "number" }] },
      { ...rec("A"), m: [{ n: "x", h: "", k: "method", t: "number", args: [{ n: "a", h: "" }] }] },
      { ...rec("A"), sc: 5 },
    ]) {
      expect(toRawRecord(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("toRawList refuses a list with anything but names and topics", () => {
    expect(toRawList(LIST)).toEqual(LIST);
    expect(toRawList({ ...LIST, appVersion: 21 })).toBeNull();
    const { domTime: _t, ...noTime } = LIST;
    expect(toRawList(noTime)).toBeNull();
    expect(toRawList({ ...LIST, domName: null })).toBeNull();
    expect(toRawList(null)).toBeNull();
  });
});

describe("toMeta", () => {
  it("reads a meta with the DOM, and one from before it without", () => {
    expect(toMeta(currentMeta())).toMatchObject({ domName: "21.4", domTime: "9-7-2026 19:29:54" });
    const legacy = toMeta(legacyMeta());
    expect(legacy).not.toBeNull();
    expect(legacy).not.toHaveProperty("domName");
  });

  it("refuses a meta with one of the two, or either not a string (negative)", () => {
    const base = JSON.parse(legacyMeta());
    for (const bad of [{ domName: "21.4" }, { domTime: "x" }, { domName: 21, domTime: "x" }]) {
      expect(toMeta(JSON.stringify({ ...base, ...bad })), JSON.stringify(bad)).toBeNull();
    }
  });
});
