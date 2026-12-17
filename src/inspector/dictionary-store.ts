import {
  DICTIONARY_FORMAT,
  type Dictionary,
  type RawClass,
  type RawClassError,
  type RawList,
  type RawTopic,
} from "../../types/dictionary";
import type { DictionaryOutcome } from "../console/run-script";
import { assembleDictionary, classListHash } from "./assemble";
import { errorMessage, isObject as isObj, isString as isStr } from "../../types/guards";

/**
 * Caches the dictionary in CC3's data folder, per InDesign major version. Panel
 * load asks only for the class list. Generating blocks the panel and refuses console commands
 * (CC3-D22), so it happens only when there is no usable cache or when the user asks. A cache from
 * another InDesign or DOM is still served, marked `stale`, and the user picks when to regenerate
 * (CC3-T76).
 */

export const DICTIONARY_FILE = "dictionary.json";
export const DICTIONARY_META_FILE = "dictionary-meta.json";
/** Classes per engine call, few enough for the progress to move between calls. */
export const BATCH_SIZE = 50;

export interface DictionaryMeta {
  format: typeof DICTIONARY_FORMAT;
  appVersion: string;
  classListHash: string;
  /** Absent from a meta written before CC3-T76. */
  domName?: string;
  domTime?: string;
  /** The dictionary file's length in characters, to detect a truncated file. */
  chars: number;
}

export type DictionaryStatus =
  | { state: "checking" }
  | { state: "generating"; done: number; total: number }
  /**
   * `cached`: the file is on disk for the page to fetch. Otherwise only readCache has the text.
   * `stale`: it was generated from another InDesign or DOM than the running one.
   */
  | { state: "ready"; meta: DictionaryMeta; classes: number; cached: boolean; stale: boolean }
  | { state: "failed"; message: string };

export interface DictionaryFiles {
  read(name: string): string | null;
  write(name: string, text: string): void;
}

export interface DictionaryDeps {
  run(mode: "list" | "classes", names?: readonly string[]): Promise<DictionaryOutcome>;
  /** Null when there is no data folder: the dictionary is then not cached. */
  files: DictionaryFiles | null;
  onStatus(status: DictionaryStatus): void;
  batchSize?: number;
  /**
   * Runs after each progress report. It must be a real timer: awaited batches resume as microtasks,
   * so without one the host never returns to its event loop and no status reaches the page until the
   * end.
   */
  pause?: () => Promise<void>;
  busyWait?: () => Promise<void>;
}

export const BUSY_WAIT_MS = 500;
const busyWait = () => new Promise<void>((resolve) => setTimeout(resolve, BUSY_WAIT_MS));

export const HOST_PAUSE_MS = 20;
const hostPause = () => new Promise<void>((resolve) => setTimeout(resolve, HOST_PAUSE_MS));

function isTopic(v: unknown, depth = 0): v is RawTopic {
  return (
    isObj(v) &&
    isStr(v.title) &&
    (v.ref === undefined || isStr(v.ref)) &&
    (v.topics === undefined ||
      (depth < 8 && Array.isArray(v.topics) && v.topics.every((t) => isTopic(t, depth + 1))))
  );
}

export function toRawList(v: unknown): RawList | null {
  if (!isObj(v) || !isStr(v.appName) || !isStr(v.appVersion)) return null;
  if (!isStr(v.domName) || !isStr(v.domTime)) return null;
  if (!Array.isArray(v.classes) || !v.classes.every(isStr) || v.classes.length === 0) return null;
  if (!Array.isArray(v.toc) || !v.toc.every((t) => isTopic(t))) return null;
  return {
    appName: v.appName,
    appVersion: v.appVersion,
    domName: v.domName,
    domTime: v.domTime,
    classes: v.classes,
    toc: v.toc,
  };
}

const isRawType = (v: Record<string, unknown>) =>
  isStr(v.t) &&
  (v.ar === undefined || v.ar === 1) &&
  (v.v === undefined || isStr(v.v)) &&
  (v.mn === undefined || isStr(v.mn)) &&
  (v.mx === undefined || isStr(v.mx));

function isRawMember(v: unknown): boolean {
  if (!isObj(v) || !isStr(v.n) || !isStr(v.h) || !isRawType(v)) return false;
  if (v.k !== "readonly" && v.k !== "readwrite" && v.k !== "method") return false;
  return (
    v.args === undefined ||
    (Array.isArray(v.args) &&
      v.args.every(
        (a) =>
          isObj(a) && isStr(a.n) && isStr(a.h) && isRawType(a) && (a.o === undefined || a.o === 1),
      ))
  );
}

export function toRawRecord(v: unknown): RawClass | RawClassError | null {
  if (!isObj(v) || !isStr(v.n)) return null;
  if (isStr(v.err)) return { n: v.n, err: v.err };
  if (!isStr(v.h)) return null;
  for (const key of ["p", "m", "sp", "sm"]) {
    const list = v[key];
    if (!Array.isArray(list) || !list.every(isRawMember)) return null;
  }
  if (v.sc !== undefined && !isStr(v.sc)) return null;
  return v as unknown as RawClass;
}

export function toMeta(text: string | null): DictionaryMeta | null {
  if (text === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(v) || v.format !== DICTIONARY_FORMAT) return null;
  if (!isStr(v.appVersion) || !isStr(v.classListHash)) return null;
  if (typeof v.chars !== "number" || !Number.isInteger(v.chars) || v.chars <= 0) return null;
  const meta: DictionaryMeta = {
    format: DICTIONARY_FORMAT,
    appVersion: v.appVersion,
    classListHash: v.classListHash,
    chars: v.chars,
  };
  // Both or neither: a meta with one of them is not one this host wrote.
  if (isStr(v.domName) && isStr(v.domTime)) {
    meta.domName = v.domName;
    meta.domTime = v.domTime;
  } else if (v.domName !== undefined || v.domTime !== undefined) {
    return null;
  }
  return meta;
}

export function isCurrent(meta: DictionaryMeta, list: RawList, hash: string): boolean {
  return (
    meta.appVersion === list.appVersion &&
    meta.classListHash === hash &&
    meta.domName === list.domName &&
    meta.domTime === list.domTime
  );
}

export interface DictionaryStore {
  /**
   * Never throws: the outcome comes through onStatus. A call during a run joins it, but a regenerate
   * asked for during a plain check runs after it.
   */
  ensure(regenerate?: boolean): Promise<void>;
  isGenerating(): boolean;
  isBusy(): boolean;
  status(): DictionaryStatus | null;
  readCache(): string | null;
}

export function createDictionaryStore(deps: DictionaryDeps): DictionaryStore {
  const size = deps.batchSize ?? BATCH_SIZE;
  const pause = deps.pause ?? hostPause;
  const wait = deps.busyWait ?? busyWait;
  let running: Promise<void> | null = null;
  let runningRegenerates = false;
  let generating = false;
  let last: DictionaryStatus | null = null;
  let memory: string | null = null;
  const report = (s: DictionaryStatus) => {
    last = s;
    try {
      deps.onStatus(s);
    } catch (e) {
      console.warn("[cc3] Dictionary status listener failed:", e);
    }
  };

  /**
   * A meta from before CC3-T76 that matches everything else is given this DOM's name and time, so the
   * user is not asked to update a dictionary that did not change.
   */
  function usableCache(list: RawList, hash: string): DictionaryMeta | null {
    if (!deps.files) return null;
    const meta = toMeta(deps.files.read(DICTIONARY_META_FILE));
    if (!meta) return null;
    // The dictionary file may be missing or cut short although its meta is there.
    const text = deps.files.read(DICTIONARY_FILE);
    if (text === null || text.length !== meta.chars) return null;
    if (
      meta.domName === undefined &&
      meta.appVersion === list.appVersion &&
      meta.classListHash === hash
    ) {
      const upgraded = { ...meta, domName: list.domName, domTime: list.domTime };
      try {
        deps.files.write(DICTIONARY_META_FILE, JSON.stringify(upgraded));
      } catch (e) {
        // The next load tries again.
        console.warn("[cc3] Could not update the dictionary's meta:", e);
      }
      return upgraded;
    }
    return meta;
  }

  async function listClasses(): Promise<DictionaryOutcome> {
    for (;;) {
      const listed = await deps.run("list");
      if (listed.ok || listed.busy !== true) return listed;
      await wait();
    }
  }

  async function generate(
    list: RawList,
    hash: string,
  ): Promise<{ dict: Dictionary; meta: DictionaryMeta }> {
    const total = list.classes.length;
    const records: (RawClass | RawClassError)[] = [];
    generating = true;
    try {
      report({ state: "generating", done: 0, total });
      await pause();
      for (let i = 0; i < total; i += size) {
        const names = list.classes.slice(i, i + size);
        const out = await deps.run("classes", names);
        if (!out.ok) throw new Error(out.message);
        if (!Array.isArray(out.data) || out.data.length !== names.length) {
          throw new Error("The dictionary engine sent a batch that does not match its classes");
        }
        for (let j = 0; j < names.length; j++) {
          const rec = toRawRecord(out.data[j]);
          records.push(
            rec && rec.n === names[j]
              ? rec
              : { n: names[j], err: "The engine's record for it was malformed" },
          );
        }
        report({ state: "generating", done: Math.min(i + size, total), total });
        await pause();
      }
    } finally {
      generating = false;
    }
    const dict = assembleDictionary(list, records);
    const text = JSON.stringify(dict);
    const meta: DictionaryMeta = {
      format: DICTIONARY_FORMAT,
      appVersion: list.appVersion,
      classListHash: hash,
      domName: list.domName,
      domTime: list.domTime,
      chars: text.length,
    };
    memory = null;
    if (deps.files) {
      try {
        // The meta is spoiled first and written last, so a generation cut short leaves no cache that
        // looks current. UXP's fs has no synchronous rename to swap a finished file in.
        deps.files.write(DICTIONARY_META_FILE, "{}");
        deps.files.write(DICTIONARY_FILE, text);
        deps.files.write(DICTIONARY_META_FILE, JSON.stringify(meta));
      } catch (e) {
        // This session gets the dictionary over the bridge, and the next one generates it again.
        console.warn("[cc3] Could not cache the dictionary:", e);
        memory = text;
      }
    } else {
      memory = text;
    }
    return { dict, meta };
  }

  async function run(regenerate: boolean): Promise<void> {
    report({ state: "checking" });
    try {
      const listed = await listClasses();
      if (!listed.ok) throw new Error(listed.message);
      const list = toRawList(listed.data);
      if (!list) throw new Error("The dictionary engine sent a class list that is not one");
      const hash = classListHash(list.classes);
      const cached = regenerate ? null : usableCache(list, hash);
      if (cached) {
        memory = null;
        const stale = !isCurrent(cached, list, hash);
        // The running InDesign's class count, even for a stale cache: the cache's own would mean
        // parsing it.
        report({
          state: "ready",
          meta: cached,
          classes: list.classes.length,
          cached: true,
          stale,
        });
        return;
      }
      const { dict, meta } = await generate(list, hash);
      report({
        state: "ready",
        meta,
        classes: dict.classes.length,
        cached: memory === null,
        stale: false,
      });
    } catch (e) {
      report({ state: "failed", message: errorMessage(e) });
    }
  }

  return {
    ensure(regenerate = false) {
      if (running !== null && !(regenerate && !runningRegenerates)) return running;
      const before = running ?? Promise.resolve();
      runningRegenerates = regenerate;
      const next: Promise<void> = before
        .then(() => run(regenerate))
        .finally(() => {
          if (running === next) {
            running = null;
            runningRegenerates = false;
          }
        });
      running = next;
      return next;
    },
    isGenerating: () => generating,
    isBusy: () => running !== null,
    status: () => last,
    readCache() {
      if (memory !== null) return memory;
      if (!deps.files) return null;
      const text = deps.files.read(DICTIONARY_FILE);
      const meta = toMeta(deps.files.read(DICTIONARY_META_FILE));
      return text !== null && meta !== null && text.length === meta.chars ? text : null;
    },
  };
}
