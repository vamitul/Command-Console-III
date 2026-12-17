import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

/**
 * The real pickers are unmeasured over a modal; here every outcome must be a value and
 * nothing may throw.
 */
const h = vi.hoisted(() => ({
  fs: {} as Record<string, unknown>,
  storage: { localFileSystem: null as unknown },
}));
vi.mock("uxp", () => ({ storage: h.storage }));

let files: typeof import("./files");

const file = (over: Record<string, unknown> = {}) => ({
  name: "init.jsx",
  read: vi.fn(async () => "var a = 1;"),
  write: vi.fn(async () => 10),
  getMetadata: vi.fn(async () => ({ size: 10 })),
  ...over,
});

beforeEach(async () => {
  vi.resetModules();
  h.storage.localFileSystem = {
    getFileForOpening: vi.fn(async () => file()),
    getFileForSaving: vi.fn(async () => file()),
  };
  files = await import("./files");
});

const fsys = () =>
  h.storage.localFileSystem as {
    getFileForOpening: ReturnType<typeof vi.fn>;
    getFileForSaving: ReturnType<typeof vi.fn>;
  };

describe("load", () => {
  it("returns the file's text, offering the engine's extensions", async () => {
    expect(await files.prefsFiles.load("extendscript")).toEqual({
      kind: "text",
      text: "var a = 1;",
      name: "init.jsx",
    });
    expect(fsys().getFileForOpening).toHaveBeenCalledWith({ types: ["jsx", "js", "txt"] });
    await files.prefsFiles.load("uxp");
    expect(fsys().getFileForOpening).toHaveBeenLastCalledWith({ types: ["idjs", "js", "txt"] });
  });

  it.for([null, undefined])("a cancelled pick (%j) is a value, not an error", async (answer) => {
    fsys().getFileForOpening.mockResolvedValue(answer);
    expect(await files.prefsFiles.load("uxp")).toEqual({ kind: "cancelled" });
  });

  it("refuses a file over 1 MB by its metadata, without reading it (negative)", async () => {
    const big = file({ getMetadata: vi.fn(async () => ({ size: files.MAX_INIT_FILE_BYTES + 1 })) });
    fsys().getFileForOpening.mockResolvedValue(big);
    expect(await files.prefsFiles.load("uxp")).toEqual({
      kind: "error",
      message: "init.jsx is larger than 1 MB: it was not loaded.",
    });
    expect(big.read).not.toHaveBeenCalled();
  });

  it("accepts a file of exactly 1 MB", async () => {
    fsys().getFileForOpening.mockResolvedValue(
      file({ getMetadata: vi.fn(async () => ({ size: files.MAX_INIT_FILE_BYTES })) }),
    );
    expect((await files.prefsFiles.load("uxp")).kind).toBe("text");
  });

  it("an entry that cannot tell its size is checked on the text it read (negative)", async () => {
    const big = file({
      getMetadata: undefined,
      read: vi.fn(async () => "x".repeat(files.MAX_INIT_FILE_BYTES + 1)),
    });
    fsys().getFileForOpening.mockResolvedValue(big);
    expect((await files.prefsFiles.load("uxp")).kind).toBe("error");
  });

  it("a read error is a message, not a throw (negative)", async () => {
    fsys().getFileForOpening.mockResolvedValue(
      file({
        read: vi.fn(async () => {
          throw new Error("access denied");
        }),
      }),
    );
    expect(await files.prefsFiles.load("uxp")).toEqual({
      kind: "error",
      message: "Could not load the file: access denied",
    });
  });

  it("binary content (not a string) is refused (negative)", async () => {
    fsys().getFileForOpening.mockResolvedValue(
      file({ read: vi.fn(async () => new ArrayBuffer(4)) }),
    );
    expect(await files.prefsFiles.load("uxp")).toEqual({
      kind: "error",
      message: "init.jsx is not a text file.",
    });
  });

  it("a picker that throws is a message (negative)", async () => {
    fsys().getFileForOpening.mockRejectedValue(new Error("no picker"));
    expect((await files.prefsFiles.load("uxp")).kind).toBe("error");
  });

  it("a host without the file system says so (negative)", async () => {
    h.storage.localFileSystem = null;
    expect(await files.prefsFiles.load("uxp")).toEqual({
      kind: "error",
      message: "This InDesign cannot open files from here.",
    });
  });
});

describe("save", () => {
  it("writes the text to the picked file", async () => {
    const target = file();
    fsys().getFileForSaving.mockResolvedValue(target);
    expect(await files.prefsFiles.save("uxp", "const a = 1;")).toEqual({
      kind: "saved",
      name: "init.jsx",
    });
    expect(target.write).toHaveBeenCalledWith("const a = 1;");
    expect(fsys().getFileForSaving).toHaveBeenCalledWith("init.idjs", {
      types: ["idjs", "js", "txt"],
    });
    await files.prefsFiles.save("extendscript", "x");
    expect(fsys().getFileForSaving).toHaveBeenLastCalledWith("init.jsx", {
      types: ["jsx", "js", "txt"],
    });
  });

  it.for([null, undefined])("a cancelled pick (%j) writes nothing", async (answer) => {
    fsys().getFileForSaving.mockResolvedValue(answer);
    expect(await files.prefsFiles.save("uxp", "x")).toEqual({ kind: "cancelled" });
  });

  it("a write error is a message, not a throw (negative)", async () => {
    fsys().getFileForSaving.mockResolvedValue(
      file({
        write: vi.fn(async () => {
          throw new Error("disk full");
        }),
      }),
    );
    expect(await files.prefsFiles.save("uxp", "x")).toEqual({
      kind: "error",
      message: "Could not save the file: disk full",
    });
  });

  it("a host without the file system says so (negative)", async () => {
    h.storage.localFileSystem = {};
    expect((await files.prefsFiles.save("uxp", "x")).kind).toBe("error");
  });
});
