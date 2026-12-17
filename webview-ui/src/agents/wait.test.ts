import { describe, expect, it, vi } from "vite-plus/test";
import type { AgentContext } from "../../../types/messages";
import { notifySelection, onSelection } from "./selection";
import { isUsersEvent, selectionAnswer, SETTLE_MS } from "./wait";

const context = (over: Partial<AgentContext> = {}): AgentContext => ({
  indesign: { year: 2025, version: "20.5", locale: null },
  cc3: { version: "0", undoPerCommand: false, transpileBypass: false },
  documents: [
    {
      specifier: "/document[@id=1]",
      name: "back.indd",
      active: false,
      saved: true,
      modified: false,
      path: "C:/back.indd",
      pages: 1,
      hidden: false,
    },
    {
      specifier: "/document[@id=2]",
      name: "front.indd",
      active: true,
      saved: false,
      modified: true,
      path: null,
      pages: 3,
      hidden: false,
    },
  ],
  selection: { total: 1, items: [{ constructorName: "Word", specifier: "/w" }] },
  units: null,
  ...over,
});

describe("selectionAnswer", () => {
  it("gives the selection and the active document", () => {
    expect(selectionAnswer(context())).toEqual({
      selected: true,
      document: { name: "front.indd", specifier: "/document[@id=2]" },
      selection: { total: 1, items: [{ constructorName: "Word", specifier: "/w" }] },
    });
  });

  it("is null when nothing is selected, and has no document when none is active (negative)", () => {
    expect(selectionAnswer(context({ selection: { total: 0, items: [] } }))).toBeNull();
    const none = selectionAnswer(context({ documents: [] }));
    expect(none).toMatchObject({ selected: true, document: null });
  });
});

describe("isUsersEvent", () => {
  it("is the user's only with nothing going and the settle time past", () => {
    expect(isUsersEvent(false, 0, SETTLE_MS)).toBe(true);
    expect(isUsersEvent(true, 0, 10 * SETTLE_MS)).toBe(false);
    expect(isUsersEvent(false, 1000, 1000 + SETTLE_MS - 1)).toBe(false);
  });
});

describe("selection events", () => {
  it("reach every listener, the same label twice included, until each stops", () => {
    const a = vi.fn();
    const b = vi.fn();
    const stopA = onSelection(a);
    const stopB = onSelection(b);
    notifySelection("Rectangle");
    notifySelection("Rectangle");
    stopA();
    notifySelection(null);
    stopB();
    notifySelection("Oval");
    expect(a.mock.calls).toEqual([["Rectangle"], ["Rectangle"]]);
    expect(b.mock.calls).toEqual([["Rectangle"], ["Rectangle"], [null]]);
  });

  it("a listener that throws is skipped, never the others (negative)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ok = vi.fn();
    const stopBad = onSelection(() => {
      throw new Error("boom");
    });
    const stopOk = onSelection(ok);
    expect(() => notifySelection("Rectangle")).not.toThrow();
    expect(ok).toHaveBeenCalledWith("Rectangle");
    expect(warn).toHaveBeenCalledOnce();
    stopBad();
    stopOk();
    warn.mockRestore();
  });
});
