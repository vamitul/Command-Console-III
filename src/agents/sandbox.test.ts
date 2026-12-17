import { describe, expect, it, vi } from "vite-plus/test";
import { runSandboxed, toSandboxClosed, toSandboxOpened, type SandboxEngines } from "./sandbox";
import type { ExecuteResult } from "../../types/messages";

const OPENED = {
  document: { name: "Book.indd", specifier: "/document[@id=1]", id: 1, modified: true },
  copy: { id: 7, name: "cc3-sandbox-x.indd" },
  undo: { count: 3, top: "Place" },
};
const CLOSED = {
  original: { changed: false, undone: false, closed: false, modified: true },
  copyClosed: true,
  deleted: true,
};
const RENDER = {
  document: { name: "cc3-sandbox-x.indd", specifier: "/document[@id=7]" },
  page: { name: "1", position: 1, count: 2 },
  width: 612,
  height: 792,
  resolution: 72,
};
const PATH = "C:/Temp/cc3-sandbox-x.indd";
const PNG = "C:/Temp/cc3-sandbox-x.png";

function engines(over: Partial<Record<keyof SandboxEngines, unknown>> = {}) {
  const e = {
    open: vi.fn().mockResolvedValue(over.open ?? { ok: true, data: OPENED }),
    render: vi.fn().mockResolvedValue(over.render ?? { ok: true, data: RENDER }),
    close: vi.fn().mockResolvedValue(over.close ?? { ok: true, data: CLOSED }),
  };
  return e;
}
const ran = (ok = true): ExecuteResult => ({
  requestId: "r1",
  engine: "uxp",
  ok,
  ...(ok
    ? { result: { dataType: "NUMBER", response: 1 } }
    : { error: { dataType: "ERROR", response: { name: "Error", message: "boom" } } }),
  logs: [],
  durationMs: 4,
});
const req = (render = false) => ({
  requestId: "r1",
  engine: "uxp" as const,
  sandbox: {
    path: PATH,
    document: "/document[@id=1]",
    ...(render ? { render: { path: PNG, page: 1, size: 300 } } : {}),
  },
});

describe("runSandboxed", () => {
  it("opens the copy, runs on its id, renders it, closes it: the report says so", async () => {
    const e = engines();
    const run = vi.fn().mockResolvedValue(ran());
    const r = await runSandboxed(req(true), "Agent: 1", e, run);
    expect(e.open).toHaveBeenCalledWith({ path: PATH, document: "/document[@id=1]" });
    expect(run).toHaveBeenCalledWith(7);
    expect(e.render).toHaveBeenCalledWith({
      path: PNG,
      document: "/document[@id=7]",
      page: 1,
      spread: false,
      size: 300,
    });
    expect(e.close).toHaveBeenCalledWith({
      path: PATH,
      originalId: 1,
      copyId: 7,
      undoCount: 3,
      undoTop: "Place",
      undoName: "Agent: 1",
    });
    expect(r).toEqual({
      ...ran(),
      sandbox: {
        document: { name: "Book.indd", specifier: "/document[@id=1]", modified: true },
        original: CLOSED.original,
        cleanedUp: true,
        render: RENDER,
      },
    });
    const order = [e.open, run, e.render, e.close].map((f) => f.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a! - b!));
  });

  it("a copy that cannot be made: the run does not happen, nothing to close (negative)", async () => {
    const e = engines({ open: { ok: false, message: "No document is open" } });
    const run = vi.fn();
    const r = await runSandboxed(req(), "Agent: 1", e, run);
    expect(run).not.toHaveBeenCalled();
    expect(e.close).not.toHaveBeenCalled();
    expect(r.ok).toBe(false);
    expect(r.error?.response).toMatchObject({
      message: "The sandbox copy could not be made: No document is open",
    });
    expect(r.sandbox).toBeUndefined();
    const thrown = engines();
    thrown.open.mockRejectedValue(new Error("doScript failed"));
    const t = await runSandboxed(req(), "Agent: 1", thrown, run);
    expect(t.error?.response).toMatchObject({
      message: "The sandbox copy could not be made: doScript failed",
    });
  });

  it("a run that fails still closes the copy, and keeps its error (negative)", async () => {
    const e = engines();
    const r = await runSandboxed(req(true), "Agent: 1", e, async () => ran(false));
    expect(r.ok).toBe(false);
    expect(r.error?.response).toMatchObject({ message: "boom" });
    expect(e.close).toHaveBeenCalledTimes(1);
    expect(r.sandbox?.cleanedUp).toBe(true);
  });

  it("an open answer that is not a copy: no run, the copy is still closed by its path (negative)", async () => {
    const e = engines({ open: { ok: true, data: { copy: "?" } } });
    const run = vi.fn();
    const r = await runSandboxed(req(), "Agent: 1", e, run);
    expect(run).not.toHaveBeenCalled();
    expect(r.ok).toBe(false);
    expect(r.error?.response).toMatchObject({
      message: "The sandbox engine sent an answer that is not a copy",
    });
    expect(e.close).toHaveBeenCalledWith(
      expect.objectContaining({ path: PATH, originalId: 0, copyId: 0 }),
    );
  });

  it("a render that fails or is not a render is reported; the run stands (negative)", async () => {
    const failed = await runSandboxed(
      req(true),
      "Agent: 1",
      engines({ render: { ok: false, message: "there is no page 9" } }),
      async () => ran(),
    );
    expect(failed.ok).toBe(true);
    expect(failed.sandbox).toMatchObject({ renderError: "there is no page 9", cleanedUp: true });
    expect(failed.sandbox?.render).toBeUndefined();
    const bad = await runSandboxed(
      req(true),
      "Agent: 1",
      engines({ render: { ok: true, data: { width: "wide" } } }),
      async () => ran(),
    );
    expect(bad.sandbox?.renderError).toBe("The render engine sent an answer that is not a render");
    const thrown = engines();
    thrown.render.mockRejectedValue(new Error("busy"));
    const t = await runSandboxed(req(true), "Agent: 1", thrown, async () => ran());
    expect(t.sandbox?.renderError).toBe("busy");
    expect(thrown.close).toHaveBeenCalled();
  });

  it("no render asked, none made", async () => {
    const e = engines();
    const r = await runSandboxed(req(), "Agent: 1", e, async () => ran());
    expect(e.render).not.toHaveBeenCalled();
    expect(r.sandbox).not.toHaveProperty("render");
    expect(r.sandbox).not.toHaveProperty("renderError");
  });

  it("the user's document changed and was undone: passed on as the engine says", async () => {
    const original = { changed: true, undone: true, closed: false, modified: false };
    const r = await runSandboxed(
      req(),
      "Agent: 1",
      engines({ close: { ok: true, data: { ...CLOSED, original } } }),
      async () => ran(),
    );
    expect(r.sandbox?.original).toEqual(original);
  });

  it("a close that fails, throws, or leaves the file: not cleaned up, and why (negative)", async () => {
    const failed = await runSandboxed(
      req(),
      "Agent: 1",
      engines({ close: { ok: false, message: "A console command is already running" } }),
      async () => ran(),
    );
    expect(failed.sandbox).toMatchObject({
      cleanedUp: false,
      cleanupError: "A console command is already running",
    });
    // Nothing is known of the user's document then.
    expect(failed.sandbox).not.toHaveProperty("original");
    const thrown = engines();
    thrown.close.mockRejectedValue(new Error("doScript failed"));
    const t = await runSandboxed(req(), "Agent: 1", thrown, async () => ran());
    expect(t.sandbox).toMatchObject({ cleanedUp: false, cleanupError: "doScript failed" });
    const kept = await runSandboxed(
      req(),
      "Agent: 1",
      engines({ close: { ok: true, data: { ...CLOSED, deleted: false } } }),
      async () => ran(),
    );
    expect(kept.sandbox).toMatchObject({
      cleanedUp: false,
      cleanupError: "the copy's file was not deleted",
    });
    const open = await runSandboxed(
      req(),
      "Agent: 1",
      engines({
        close: {
          ok: true,
          data: { ...CLOSED, copyClosed: false, problem: "the copy did not close: x" },
        },
      }),
      async () => ran(),
    );
    expect(open.sandbox).toMatchObject({
      cleanedUp: false,
      cleanupError: "the copy did not close: x",
    });
  });
});

describe("the sandbox engine's answers, checked", () => {
  it("takes a well-formed open and close", () => {
    expect(toSandboxOpened(OPENED)).toEqual(OPENED);
    expect(
      toSandboxOpened({ ...OPENED, document: { ...OPENED.document, specifier: null } }),
    ).not.toBeNull();
    expect(toSandboxClosed(CLOSED)).toEqual(CLOSED);
    expect(toSandboxClosed({ ...CLOSED, problem: "x" })).toEqual({ ...CLOSED, problem: "x" });
  });

  it("refuses anything else (negative)", () => {
    for (const bad of [
      null,
      [],
      "x",
      { ...OPENED, copy: { id: 0, name: "c" } },
      { ...OPENED, copy: { id: 1, name: "c" } }, // the copy cannot be the document itself
      { ...OPENED, document: { ...OPENED.document, id: 1.5 } },
      { ...OPENED, undo: { count: -1, top: "" } },
      { ...OPENED, undo: { count: 1, top: 3 } },
      { ...OPENED, document: { name: "B", specifier: null, id: 1 } }, // no modified flag
      { document: OPENED.document, copy: OPENED.copy },
    ])
      expect(toSandboxOpened(bad)).toBeNull();
    for (const bad of [
      null,
      { ...CLOSED, original: { ...CLOSED.original, changed: "yes" } },
      { ...CLOSED, original: { ...CLOSED.original, modified: 1 } },
      { ...CLOSED, deleted: undefined },
      { ...CLOSED, problem: 4 },
      { copyClosed: true, deleted: true },
    ])
      expect(toSandboxClosed(bad)).toBeNull();
  });
});
