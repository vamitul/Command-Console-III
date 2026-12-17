import { describe, expect, it, vi } from "vite-plus/test";
import { RENDER_SIZE_DEFAULT } from "../../types/agent-link";
import { INSPECT_BUSY } from "./inspect";
import { render, toRender } from "./render";

const page = {
  document: { name: "Untitled-1", specifier: "/document[@id=1]" },
  page: { name: "1", position: 1, count: 3 },
  width: 612,
  height: 792,
  resolution: 109.09,
};
const spread = {
  ...page,
  page: { name: "2", position: 2, count: 3 },
  spread: ["2", "3"],
  width: 1224,
};
const path = "C:/Temp/cc3-render-1.png";

describe("toRender", () => {
  it("takes a page and a spread, and keeps nothing else", () => {
    expect(toRender(page)).toEqual(page);
    expect(toRender(spread)).toEqual(spread);
    expect(toRender({ ...page, extra: 1 })).toEqual(page);
    expect(toRender({ ...page, document: { name: "x", specifier: null } })).toMatchObject({
      document: { specifier: null },
    });
  });

  it("refuses anything that is not a render (negative)", () => {
    for (const v of [
      null,
      [],
      "x",
      { ...page, document: null },
      { ...page, document: { name: 1, specifier: null } },
      { ...page, page: { name: "1", position: 0, count: 3 } },
      { ...page, page: { name: "1", position: 4, count: 3 } },
      { ...page, page: { name: "1", position: 1.5, count: 3 } },
      { ...page, width: 0 },
      { ...page, height: -1 },
      { ...page, resolution: Number.NaN },
      { ...page, spread: "2-3" },
      { ...page, spread: [2, 3] },
    ])
      expect(toRender(v)).toBeNull();
  });
});

describe("render", () => {
  it("asks the engine with the defaults: the shown page, not its spread, the default size", async () => {
    const run = vi.fn(async () => ({ ok: true as const, data: page }));
    expect(await render({ path }, run)).toEqual({ render: page });
    expect(run).toHaveBeenCalledWith({
      path,
      document: undefined,
      page: 0,
      spread: false,
      size: RENDER_SIZE_DEFAULT,
    });
  });

  it("passes what the agent asked for", async () => {
    const run = vi.fn(async () => ({ ok: true as const, data: spread }));
    await render({ path, document: "/document[@id=1]", page: 2, spread: true, size: 800 }, run);
    expect(run).toHaveBeenCalledWith({
      path,
      document: "/document[@id=1]",
      page: 2,
      spread: true,
      size: 800,
    });
  });

  it("says the engine is busy, passes on its failure, and refuses a malformed answer (negative)", async () => {
    const busy = vi.fn(async () => ({ ok: false as const, message: "x", busy: true as const }));
    expect(await render({ path }, busy)).toEqual({ error: INSPECT_BUSY });
    const failed = vi.fn(async () => ({ ok: false as const, message: "No document is open" }));
    expect(await render({ path }, failed)).toEqual({ error: "No document is open" });
    const junk = vi.fn(async () => ({ ok: true as const, data: { width: 1 } }));
    expect(await render({ path }, junk)).toEqual({
      error: "The render engine sent an answer that is not a render",
    });
  });
});
