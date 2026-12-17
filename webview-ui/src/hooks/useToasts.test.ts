import { describe, expect, it } from "vite-plus/test";
import { act, renderHook } from "@testing-library/react";
import { emptyToasts, toastReducer, useToasts, type ToastState } from "./useToasts";
import type { ToastId } from "../../../types/messages";

const start = emptyToasts as ToastState<string>;
const run = (...actions: Parameters<typeof toastReducer<string>>[1][]) =>
  actions.reduce((s, a) => toastReducer(s, a), start);
const show = (id: string) => ({ type: "show" as const, id });

describe("toastReducer", () => {
  it("shows the first toast at once", () => {
    expect(run(show("a")).current).toMatchObject({ id: "a", count: 1 });
  });

  it("counts a repeat of the shown toast and restarts it", () => {
    const once = run(show("a"));
    const twice = toastReducer(once, show("a"));
    expect(twice.current).toMatchObject({ id: "a", count: 2 });
    expect(twice.current?.key).not.toBe(once.current?.key);
    expect(twice.queue).toEqual([]);
  });

  it("queues a different toast once, and shows it when the first is dismissed", () => {
    const s = run(show("a"), show("b"), show("b"), show("c"));
    expect(s.current?.id).toBe("a");
    expect(s.queue).toEqual(["b", "c"]);
    const next = toastReducer(s, { type: "dismiss" });
    expect(next.current).toMatchObject({ id: "b", count: 1 });
    expect(next.queue).toEqual(["c"]);
  });

  it("dismissing the last toast leaves nothing; dismissing nothing changes nothing", () => {
    const s = run(show("a"), { type: "dismiss" });
    expect(s.current).toBeNull();
    expect(toastReducer(s, { type: "dismiss" })).toBe(s);
  });

  it("drop removes an id from the screen and the queue", () => {
    const s = run(show("a"), show("b"), show("c"));
    const noB = toastReducer(s, { type: "drop", id: "b" });
    expect(noB.current?.id).toBe("a");
    expect(noB.queue).toEqual(["c"]);
    const noA = toastReducer(noB, { type: "drop", id: "a" });
    expect(noA.current?.id).toBe("c");
    expect(toastReducer(noA, { type: "drop", id: "zzz" })).toBe(noA);
  });

  it("a note follows its toast: the latest one, shown or queued", () => {
    const note = (id: string, n: string) => ({ type: "show" as const, id, note: n });
    const s = run(note("a", "1 MB"), note("a", "2 MB"), note("b", "x"), note("b", "y"));
    expect(s.current).toMatchObject({ id: "a", count: 2, note: "2 MB" });
    expect(toastReducer(s, { type: "dismiss" }).current).toMatchObject({ id: "b", note: "y" });
    expect(run(show("a")).current?.note).toBeUndefined();
  });
});

describe("useToasts", () => {
  const ID: ToastId = "uxp-returned-promise";

  it("a toast that cannot be silenced shows even when an old list hides it", () => {
    const { result } = renderHook(() => useToasts(["copy-failed", "copied"]));
    act(() => result.current.show("copied"));
    expect(result.current.current).toBeNull();
    act(() => result.current.show("copy-failed"));
    expect(result.current.current?.id).toBe("copy-failed");
  });

  it("shows a toast that is not hidden", () => {
    const { result } = renderHook(() => useToasts([]));
    act(() => result.current.show(ID));
    expect(result.current.current?.id).toBe(ID);
    act(() => result.current.dismiss());
    expect(result.current.current).toBeNull();
  });

  it("never shows a hidden toast", () => {
    const { result } = renderHook(() => useToasts([ID]));
    act(() => result.current.show(ID));
    expect(result.current.current).toBeNull();
  });

  it("hiding the shown toast takes it off the screen; showing it again does nothing", () => {
    const { result, rerender } = renderHook(({ hidden }) => useToasts(hidden), {
      initialProps: { hidden: [] as ToastId[] },
    });
    act(() => result.current.show(ID));
    rerender({ hidden: [ID] });
    expect(result.current.current).toBeNull();
    act(() => result.current.show(ID));
    expect(result.current.current).toBeNull();
  });

  it("a reset (hidden emptied) lets it show again", () => {
    const { result, rerender } = renderHook(({ hidden }) => useToasts(hidden), {
      initialProps: { hidden: [ID] as ToastId[] },
    });
    rerender({ hidden: [] });
    act(() => result.current.show(ID));
    expect(result.current.current?.id).toBe(ID);
  });

  it("keeps show stable across renders", () => {
    const { result, rerender } = renderHook(({ hidden }) => useToasts(hidden), {
      initialProps: { hidden: [] as ToastId[] },
    });
    const first = result.current.show;
    rerender({ hidden: [ID] });
    expect(result.current.show).toBe(first);
  });
});
