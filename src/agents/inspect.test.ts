import { describe, expect, it, vi } from "vite-plus/test";
import { INSPECT_PAGE_DEFAULT } from "../../types/agent-link";
import { inspect, INSPECT_BUSY, isInspectValue, toInspection } from "./inspect";

const target = { class: "Document", specifier: "/document[@id=1]" };
const properties = {
  target,
  total: 3,
  offset: 0,
  kind: "properties",
  properties: [
    { name: "name", value: "Untitled-1" },
    { name: "pages", value: { collection: "Pages", length: 2 } },
    { name: "zeroPoint", value: { array: 2, items: [0, 0] } },
  ],
};
const items = {
  target,
  total: 2,
  offset: 1,
  kind: "items",
  property: "pages",
  items: [
    { index: 1, value: { object: "Page", specifier: "/document[@id=1]//page[@id=9]" }, name: "2" },
  ],
};

describe("isInspectValue", () => {
  it.each([
    null,
    "text",
    0,
    -1.5,
    true,
    { enum: "LEFT_ALIGN", value: 1818584692 },
    { object: "Page", specifier: "/document[@id=1]//page[@id=9]" },
    { object: "Application", specifier: null },
    { collection: "Pages", length: 3 },
    { array: 12, items: [1, "a", { object: "Page", specifier: null }] },
    { array: 1, items: [{ array: 3, items: [] }] },
    { text: "12 mm", class: "UnitValue" },
    { text: "[object Object]" },
    { error: "Error: no such property" },
  ])("takes %j", (v) => {
    expect(isInspectValue(v)).toBe(true);
  });

  it.each([
    undefined,
    Number.NaN,
    Infinity,
    [],
    {},
    { enum: 1, value: 1 },
    { object: "Page" },
    { object: "Page", specifier: 3 },
    { collection: "Pages" },
    { array: -1, items: [] },
    { array: 1, items: [undefined] },
    // An array's items hold no items of their own past the second level.
    { array: 1, items: [{ array: 1, items: [{ array: 0, items: [] }] }] },
    { text: 5 },
    { text: "x", class: 5 },
    { error: null },
  ])("refuses %j (negative)", (v) => {
    expect(isInspectValue(v)).toBe(false);
  });
});

describe("toInspection", () => {
  it("takes a page of properties and a page of items", () => {
    expect(toInspection(properties)).toEqual(properties);
    expect(toInspection(items)).toEqual(items);
  });

  it.each([
    null,
    "x",
    { ...properties, target: null },
    { ...properties, target: { class: 1, specifier: null } },
    { ...properties, total: -1 },
    { ...properties, offset: "0" },
    { ...properties, kind: "other" },
    { ...properties, properties: "x" },
    { ...properties, properties: [{ name: 1, value: 1 }] },
    { ...properties, properties: [{ name: "x", value: undefined }] },
    { ...items, property: undefined },
    { ...items, items: [{ index: -1, value: 1 }] },
    { ...items, items: [{ index: 0, value: 1, name: 3 }] },
  ])("refuses a malformed answer (negative) %#", (v) => {
    expect(toInspection(v)).toBeNull();
  });
});

describe("inspect", () => {
  it("asks the engine for the page, the default limit when none is given", async () => {
    const run = vi.fn(async () => ({ ok: true as const, data: properties }));
    expect(await inspect({ target: "/document[@id=1]" }, run)).toEqual({
      inspection: properties,
    });
    expect(run).toHaveBeenCalledWith({
      target: "/document[@id=1]",
      property: undefined,
      offset: 0,
      limit: INSPECT_PAGE_DEFAULT,
    });
  });

  it("says the engine is busy, passes on its failure, and refuses a malformed answer (negative)", async () => {
    const busy = vi.fn(async () => ({ ok: false as const, message: "x", busy: true as const }));
    expect(await inspect({}, busy)).toEqual({ error: INSPECT_BUSY });
    const failed = vi.fn(async () => ({
      ok: false as const,
      message: "Nothing has that specifier",
    }));
    expect(await inspect({}, failed)).toEqual({ error: "Nothing has that specifier" });
    const junk = vi.fn(async () => ({ ok: true as const, data: { kind: "properties" } }));
    expect(await inspect({}, junk)).toEqual({
      error: "The inspect engine sent an answer that is not an inspection",
    });
  });
});
