import { describe, expect, it, vi } from "vite-plus/test";
import { FIT_SELECTION, fitWindow, highlight, toHighlight } from "./highlight";
import { INSPECT_BUSY } from "./inspect";

const item = {
  document: { name: "Untitled-1", specifier: "/document[@id=1]" },
  target: { constructorName: "Rectangle", specifier: "/document[@id=1]//rectangle[@id=9]" },
  kind: "item" as const,
  selected: true,
  page: "3",
};
const fits = { page: "fitPage", spread: "fitSpread" };

describe("toHighlight", () => {
  it("takes each kind, a reason and a null page, and keeps nothing else", () => {
    expect(toHighlight(item)).toEqual(item);
    expect(toHighlight({ ...item, extra: 1 })).toEqual(item);
    for (const kind of ["text", "page", "spread", "document"])
      expect(toHighlight({ ...item, kind })).toMatchObject({ kind });
    expect(toHighlight({ ...item, selected: false, reason: "locked", page: null })).toEqual({
      ...item,
      selected: false,
      reason: "locked",
      page: null,
    });
  });

  it("refuses anything that is not a highlight (negative)", () => {
    for (const v of [
      null,
      [],
      "x",
      { ...item, document: null },
      { ...item, document: { name: 1, specifier: null } },
      { ...item, target: { constructorName: "Rectangle", specifier: "" } },
      { ...item, target: null },
      { ...item, kind: "story" },
      { ...item, selected: "yes" },
      { ...item, page: 3 },
      { ...item, reason: 1 },
    ])
      expect(toHighlight(v)).toBeNull();
  });
});

function fakeApp(o: { enabled?: boolean; valid?: boolean; zoom?: unknown; throwInvoke?: boolean }) {
  const invoke = vi.fn(() => {
    if (o.throwInvoke) throw new Error("Action is not enabled.");
  });
  const action = { isValid: o.valid ?? true, enabled: o.enabled ?? true, invoke };
  const itemByID = vi.fn(() => action);
  const win = { zoomPercentage: o.zoom ?? 610.4, zoom: vi.fn() };
  return { app: { menuActions: { itemByID }, activeWindow: win }, invoke, itemByID, win };
}

describe("fitWindow", () => {
  it("fits what was selected with Fit Selection in Window, and gives the zoom after", () => {
    const f = fakeApp({});
    expect(fitWindow(f.app, fits, item, true)).toEqual({ zoomed: true, zoom: 610 });
    expect(f.itemByID).toHaveBeenCalledWith(FIT_SELECTION);
    expect(f.invoke).toHaveBeenCalledOnce();
  });

  it("fits a page or spread with the window's own fit, never the menu", () => {
    const f = fakeApp({});
    expect(fitWindow(f.app, fits, { ...item, kind: "page", selected: false }, true).zoomed).toBe(
      true,
    );
    fitWindow(f.app, fits, { ...item, kind: "spread", selected: false }, true);
    expect(f.win.zoom.mock.calls).toEqual([["fitPage"], ["fitSpread"]]);
    expect(f.invoke).not.toHaveBeenCalled();
  });

  it("with no fit asked, only reads the zoom (negative)", () => {
    const f = fakeApp({});
    expect(fitWindow(f.app, fits, item, false)).toEqual({ zoomed: false, zoom: 610 });
    expect(f.invoke).not.toHaveBeenCalled();
    expect(f.win.zoom).not.toHaveBeenCalled();
  });

  it("leaves the window alone for what was not selected, and a disabled or invalid action (negative)", () => {
    for (const [o, h] of [
      [{}, { ...item, selected: false }],
      [{}, { ...item, kind: "document" as const, selected: false }],
      [{ enabled: false }, item],
      [{ valid: false }, item],
    ] as const) {
      const f = fakeApp(o);
      expect(fitWindow(f.app, fits, h, true).zoomed).toBe(false);
      expect(f.invoke).not.toHaveBeenCalled();
    }
  });

  it("never throws: a failing invoke, no window, an odd zoom (negative)", () => {
    const f = fakeApp({ throwInvoke: true });
    expect(fitWindow(f.app, fits, item, true)).toEqual({ zoomed: false, zoom: 610 });
    expect(fitWindow({}, fits, item, true)).toEqual({ zoomed: false, zoom: null });
    const throwing = {
      get activeWindow(): unknown {
        throw new Error("No documents are open.");
      },
      get menuActions(): unknown {
        throw new Error("gone");
      },
    };
    expect(fitWindow(throwing, fits, item, true)).toEqual({ zoomed: false, zoom: null });
    expect(fitWindow(fakeApp({ zoom: Number.NaN }).app, fits, item, false).zoom).toBeNull();
  });
});

describe("highlight", () => {
  const req = { target: item.target.specifier };

  it("asks the engine for the target, then zooms: fit unless zoom is false", async () => {
    const run = vi.fn(async () => ({ ok: true as const, data: item }));
    const zoom = vi.fn(() => ({ zoomed: true, zoom: 400 }));
    expect(await highlight(req, run, zoom)).toEqual({
      highlight: { ...item, zoomed: true, zoom: 400 },
    });
    expect(run).toHaveBeenCalledWith(item.target.specifier);
    expect(zoom).toHaveBeenLastCalledWith(item, true);
    await highlight({ ...req, zoom: false }, run, zoom);
    expect(zoom).toHaveBeenLastCalledWith(item, false);
  });

  it("answers the engine's failure, busy, and a malformed answer as errors, zooming nothing (negative)", async () => {
    const zoom = vi.fn(() => ({ zoomed: true, zoom: 1 }));
    expect(
      await highlight(
        req,
        async () => ({ ok: false, message: "Nothing has that specifier" }),
        zoom,
      ),
    ).toEqual({ error: "Nothing has that specifier" });
    expect(
      await highlight(req, async () => ({ ok: false, message: "busy", busy: true }), zoom),
    ).toEqual({ error: INSPECT_BUSY });
    expect(await highlight(req, async () => ({ ok: true, data: { kind: "item" } }), zoom)).toEqual({
      error: "The highlight engine sent an answer that is not a highlight",
    });
    expect(zoom).not.toHaveBeenCalled();
  });
});
