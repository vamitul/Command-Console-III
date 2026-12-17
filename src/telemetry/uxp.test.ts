import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createTelemetryIO,
  fetchPost,
  localDate,
  POST_TIMEOUT_MS,
  randomId,
  telemetryFolder,
  type TelemetryFs,
} from "./uxp";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("telemetryFolder: <userData>/command-console-iii/telemetry", () => {
  it("Windows and macOS", () => {
    expect(telemetryFolder("C:\\Users\\me\\", "win32")).toBe(
      "C:\\Users\\me\\AppData\\Roaming\\command-console-iii\\telemetry",
    );
    expect(telemetryFolder("/Users/me", "darwin")).toBe(
      "/Users/me/Library/Application Support/command-console-iii/telemetry",
    );
  });

  it.each([
    ["", "win32"],
    [undefined, "win32"],
    ["/home/v", "linux"],
  ])("none for %j on %s: the client is off (negative)", (home, platform) => {
    expect(telemetryFolder(home, platform)).toBeNull();
  });
});

/** An fs over a map, with UXP's quirks: no mkdirSync, a missing path throws a bare number. */
function fakeFs() {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const fsys: TelemetryFs = {
    readFileSync: (p) => {
      if (!files.has(p)) throw new Error("no such file or directory");
      return files.get(p)!;
    },
    writeFileSync: (p, d) => {
      if (!dirs.has(p.slice(0, p.lastIndexOf("\\")))) throw new Error("no such file or directory");
      files.set(p, d);
    },
    lstatSync: (p) => {
      if (!dirs.has(p) && !files.has(p)) throw -4058;
      return { isDirectory: () => dirs.has(p) };
    },
    readdirSync: (p) => {
      if (!dirs.has(p)) throw -4058;
      return [...files.keys()]
        .filter((f) => f.startsWith(`${p}\\`))
        .map((f) => f.slice(p.length + 1));
    },
    unlink: async (p) => {
      if (!files.delete(p)) throw new Error("no such file");
    },
    mkdir: async (p) => {
      const parts = p.split("\\");
      for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join("\\"));
    },
  };
  return { fsys, files };
}

describe("createTelemetryIO", () => {
  const F = "C:\\u\\Krommatine\\telemetry";

  it("makes the folder and its installed subfolder, then reads, writes, lists and removes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fsys, files } = fakeFs();
    const io = createTelemetryIO(F, fsys);
    expect(io.write("A.json", "x")).toBe(false);
    expect(await io.ensureFolders()).toBe(true);
    expect(io.write("A.json", "1")).toBe(true);
    expect(io.write("installed/A.json", "2")).toBe(true);
    expect(files.get(`${F}\\installed\\A.json`)).toBe("2");
    expect(io.read("A.json")).toBe("1");
    expect(io.list("installed")).toEqual(["A.json"]);
    await io.remove("installed/A.json");
    expect(io.list("installed")).toEqual([]);
  });

  it("a missing file or folder, or a failing mkdir, is null, empty or false, never a throw (negative)", async () => {
    const { fsys } = fakeFs();
    const io = createTelemetryIO(F, fsys);
    expect(io.read("none.json")).toBeNull();
    expect(io.list("installed")).toEqual([]);
    await expect(io.remove("none.json")).resolves.toBeUndefined();
    fsys.mkdir = async () => {
      throw new Error("file already exists");
    };
    expect(await io.ensureFolders()).toBe(false);
  });
});

describe("fetchPost", () => {
  it("posts the body and headers; the reply's status and JSON come back", async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(JSON.stringify({ ok: true, notice: 1 }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const reply = await fetchPost("https://t.example/v1/report", { "x-ktm-key": "k" }, "{}");
    expect(reply).toEqual({ status: 200, json: { ok: true, notice: 1 } });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://t.example/v1/report",
      expect.objectContaining({ method: "POST", headers: { "x-ktm-key": "k" }, body: "{}" }),
    );
  });

  it("a reply that is not JSON is its status with null", async () => {
    vi.stubGlobal("fetch", async () => new Response("Bad gateway", { status: 502 }));
    expect(await fetchPost("https://t.example", {}, "{}")).toEqual({ status: 502, json: null });
  });

  it("gives up after the timeout with a rejection, so the report stays queued (negative)", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const settled = expect(fetchPost("https://t.example", {}, "{}")).rejects.toThrow("aborted");
    await vi.advanceTimersByTimeAsync(POST_TIMEOUT_MS);
    await settled;
  });
});

describe("the date and the ID", () => {
  it("localDate is the local calendar day", () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("randomId is 128 bits of hex, different each time", () => {
    const a = randomId();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(randomId()).not.toBe(a);
  });
});
