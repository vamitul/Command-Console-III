import { describe, expect, it, vi } from "vite-plus/test";
import { DICTIONARY_FORMAT } from "../../types/dictionary";
import type { DictionaryMeta, DictionaryStatus } from "./dictionary-store";
import {
  answerDictionaryRequest,
  fileUrl,
  folderFiles,
  isDictionaryBusy,
  statusMessage,
} from "./host";

vi.mock("indesign", () => ({ app: { version: "21.6.0.57" } }));

const meta: DictionaryMeta = {
  format: DICTIONARY_FORMAT,
  appVersion: "21.6.0.57",
  classListHash: "0abc",
  domName: "20.4",
  domTime: "9-7-2026 19:29:54",
  chars: 10,
};
const FOLDER = "C:\\Users\\Vlad\\AppData\\Roaming\\Command-Console-III\\IDSN\\Version 21";

describe("fileUrl", () => {
  it("makes a Windows path a file URL, spaces and other characters encoded", () => {
    expect(fileUrl("C:\\Users\\Vlad\\AppData\\Version 21\\dictionary.json")).toBe(
      "file:///C:/Users/Vlad/AppData/Version%2021/dictionary.json",
    );
    expect(fileUrl("C:\\Users\\Zoë #1\\d.json")).toBe("file:///C:/Users/Zo%C3%AB%20%231/d.json");
  });

  it("makes a UNC path a file URL with its server as the host (review r-muyklxin)", () => {
    expect(fileUrl("\\\\server\\share\\Roaming\\Version 21\\dictionary.json")).toBe(
      "file://server/share/Roaming/Version%2021/dictionary.json",
    );
  });

  it("makes a macOS path a file URL", () => {
    expect(fileUrl("/Users/vlad/Library/Application Support/CC3/d.json")).toBe(
      "file:///Users/vlad/Library/Application%20Support/CC3/d.json",
    );
  });
});

describe("statusMessage", () => {
  it("names a cached dictionary by its URL, the class-list hash and DOM time as its query", () => {
    const s: DictionaryStatus = { state: "ready", meta, classes: 1100, cached: true, stale: true };
    expect(statusMessage(s, FOLDER)).toEqual({
      state: "ready",
      url: "file:///C:/Users/Vlad/AppData/Roaming/Command-Console-III/IDSN/Version%2021/dictionary.json?h=0abc&t=9-7-2026%2019%3A29%3A54",
      appVersion: "21.6.0.57",
      domName: "20.4",
      domTime: "9-7-2026 19:29:54",
      classListHash: "0abc",
      classes: 1100,
      stale: true,
    });
  });

  it("a meta without the DOM sends empty ones, never undefined (negative)", () => {
    const { domName: _n, domTime: _t, ...old } = meta;
    const m = statusMessage(
      { state: "ready", meta: old, classes: 1, cached: true, stale: false },
      FOLDER,
    );
    expect(m).toMatchObject({ domName: "", domTime: "", stale: false });
    expect(m.state === "ready" && m.url).toMatch(/\?h=0abc&t=$/);
  });

  it("gives no URL when the dictionary is not on disk, or there is no folder (negative)", () => {
    expect(
      statusMessage({ state: "ready", meta, classes: 1, cached: false, stale: false }, FOLDER),
    ).toMatchObject({ url: null });
    expect(
      statusMessage({ state: "ready", meta, classes: 1, cached: true, stale: false }, null),
    ).toMatchObject({
      url: null,
    });
  });

  it("passes the other states through", () => {
    for (const s of [
      { state: "checking" },
      { state: "generating", done: 1, total: 2 },
      { state: "failed", message: "x" },
    ] as DictionaryStatus[]) {
      expect(statusMessage(s, FOLDER)).toEqual(s);
    }
  });
});

describe("folderFiles", () => {
  it("reads and writes in the folder; a failed read is null, a failed write throws", () => {
    const disk = new Map<string, string>();
    const files = folderFiles(
      {
        readFileSync: (p) => {
          const t = disk.get(p);
          if (t === undefined) throw -4058; // A missing file throws a bare number
          return t;
        },
        writeFileSync: (p, d) => {
          if (p.includes("locked")) throw new Error("EACCES");
          disk.set(p, d);
        },
      },
      FOLDER,
    );
    files.write("dictionary.json", "{}");
    expect(disk.get(`${FOLDER}\\dictionary.json`)).toBe("{}");
    expect(files.read("dictionary.json")).toBe("{}");
    expect(files.read("missing.json")).toBeNull();
    expect(() => files.write("locked.json", "x")).toThrow("EACCES");
  });

  it("reads binary content as nothing (negative)", () => {
    const files = folderFiles(
      { readFileSync: () => new ArrayBuffer(2), writeFileSync: () => {} },
      FOLDER,
    );
    expect(files.read("dictionary.json")).toBeNull();
  });
});

describe("answerDictionaryRequest", () => {
  const fake = (status: DictionaryStatus | null) => {
    const calls: boolean[] = [];
    return {
      calls,
      store: {
        status: () => status,
        ensure: (regenerate?: boolean) => {
          calls.push(regenerate === true);
          return Promise.resolve();
        },
      },
    };
  };

  it("status: sends where the dictionary stands, and starts nothing", () => {
    const { store, calls } = fake({ state: "generating", done: 1, total: 3 });
    const sent: unknown[] = [];
    answerDictionaryRequest(store, FOLDER, "status", (m) => sent.push(m));
    expect(sent).toEqual([{ state: "generating", done: 1, total: 3 }]);
    expect(calls).toEqual([]);
  });

  it("status before anything ran: starts the check, sends nothing yet", () => {
    const { store, calls } = fake(null);
    const sent: unknown[] = [];
    answerDictionaryRequest(store, FOLDER, "status", (m) => sent.push(m));
    expect(calls).toEqual([false]);
    expect(sent).toEqual([]);
  });

  it("retry checks again; regenerate rebuilds", () => {
    const { store, calls } = fake({ state: "failed", message: "x" });
    answerDictionaryRequest(store, FOLDER, "retry", () => {});
    answerDictionaryRequest(store, FOLDER, "regenerate", () => {});
    expect(calls).toEqual([false, true]);
  });
});

describe("isDictionaryBusy", () => {
  it("is false before the store exists, without making it", () => {
    expect(isDictionaryBusy()).toBe(false);
  });
});
