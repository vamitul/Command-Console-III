import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Toast, TOAST_EXIT_MS, TOAST_MS } from "./Toast";
import type { ShownToast } from "../../hooks/useToasts";

const toast = (over: Partial<ShownToast> = {}): ShownToast => ({
  id: "uxp-returned-promise",
  count: 1,
  key: 1,
  ...over,
});

function renderToast(t = toast()) {
  const onClose = vi.fn();
  const onHide = vi.fn();
  const view = render(<Toast toast={t} onClose={onClose} onHide={onHide} />);
  return { onClose, onHide, view, el: () => screen.getByRole("status") };
}

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("Toast", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("says its message, names its id, and offers close and don't show again", () => {
    const { el } = renderToast();
    expect(el().textContent).toContain("Your command returns a promise");
    expect(el().dataset.toast).toBe("uxp-returned-promise");
    expect(screen.getByTitle("Close")).toBeTruthy();
    expect(screen.getByText("Don’t show again")).toBeTruthy();
  });

  it("shows a count only for a repeat", () => {
    const { view } = renderToast();
    expect(screen.queryByText("×2")).toBeNull();
    view.rerender(<Toast toast={toast({ count: 2, key: 2 })} onClose={vi.fn()} onHide={vi.fn()} />);
    expect(screen.getByText("×2")).toBeTruthy();
  });

  it("times out after TOAST_MS, fading out first", () => {
    const { onClose, el } = renderToast();
    advance(TOAST_MS - 1);
    expect(el().dataset.leaving).toBeUndefined();
    advance(1);
    expect(el().dataset.leaving).toBe("true");
    expect(onClose).not.toHaveBeenCalled();
    advance(TOAST_EXIT_MS);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("the pointer on it pauses the timer, and leaving resumes what was left", () => {
    const { onClose, el } = renderToast();
    advance(3000);
    fireEvent.mouseEnter(el());
    advance(TOAST_MS * 2);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseLeave(el());
    advance(TOAST_MS - 3000 - 1);
    expect(el().dataset.leaving).toBeUndefined();
    advance(1 + TOAST_EXIT_MS);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a repeat restarts the full time", () => {
    const { onClose, view } = renderToast();
    advance(TOAST_MS - 100);
    view.rerender(<Toast toast={toast({ count: 2, key: 2 })} onClose={onClose} onHide={vi.fn()} />);
    advance(TOAST_MS - 1);
    expect(onClose).not.toHaveBeenCalled();
    advance(1 + TOAST_EXIT_MS);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a repeat while fading out cancels the fade", () => {
    const { onClose, view, el } = renderToast();
    fireEvent.click(screen.getByTitle("Close"));
    view.rerender(<Toast toast={toast({ count: 2, key: 2 })} onClose={onClose} onHide={vi.fn()} />);
    advance(TOAST_EXIT_MS);
    expect(onClose).not.toHaveBeenCalled();
    expect(el().dataset.leaving).toBeUndefined();
  });

  it("close fades out, then calls onClose once, not onHide", () => {
    const { onClose, onHide } = renderToast();
    fireEvent.click(screen.getByTitle("Close"));
    fireEvent.click(screen.getByTitle("Close"));
    advance(TOAST_EXIT_MS);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onHide).not.toHaveBeenCalled();
  });

  it("don't show again fades out, then calls onHide, not onClose", () => {
    const { onClose, onHide } = renderToast();
    fireEvent.click(screen.getByText("Don’t show again"));
    advance(TOAST_EXIT_MS);
    expect(onHide).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("with reduced motion it stays until closed, draws no drain bar, and closes at once", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    const { onClose } = renderToast();
    expect(document.querySelector('[data-part="toast-drain"]')).toBeNull();
    advance(TOAST_MS * 3);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTitle("Close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe("an action", () => {
    const stale = toast({ id: "dictionary-stale" });

    it("the DOM-changed toast says so and offers Update now, on the accent", () => {
      render(<Toast toast={stale} onClose={vi.fn()} onHide={vi.fn()} onAction={vi.fn()} />);
      expect(screen.getByRole("status").textContent).toContain(
        "InDesign's DOM seems to have been updated",
      );
      const button = screen.getByRole("button", { name: "Update now" });
      expect(button).toHaveClass("bg-accent-600", "text-on-accent-500");
      expect(screen.getByText("Don’t show again")).toBeTruthy();
    });

    it("the action fades out, then calls onAction once, neither onClose nor onHide", () => {
      const onClose = vi.fn();
      const onHide = vi.fn();
      const onAction = vi.fn();
      render(<Toast toast={stale} onClose={onClose} onHide={onHide} onAction={onAction} />);
      fireEvent.click(screen.getByRole("button", { name: "Update now" }));
      expect(onAction).not.toHaveBeenCalled();
      advance(TOAST_EXIT_MS);
      expect(onAction).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
      expect(onHide).not.toHaveBeenCalled();
    });

    it("times out like any toast: nothing is run unasked (negative)", () => {
      const onClose = vi.fn();
      const onAction = vi.fn();
      render(<Toast toast={stale} onClose={onClose} onHide={vi.fn()} onAction={onAction} />);
      advance(TOAST_MS + TOAST_EXIT_MS);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onAction).not.toHaveBeenCalled();
    });

    it("shows no button without onAction, nor for a toast with no action (negative)", () => {
      const { view } = renderToast(stale);
      expect(screen.queryByRole("button", { name: "Update now" })).toBeNull();
      view.rerender(
        <Toast toast={toast()} onClose={vi.fn()} onHide={vi.fn()} onAction={vi.fn()} />,
      );
      expect(screen.queryByRole("button", { name: "Update now" })).toBeNull();
      expect(document.querySelector('[data-part="toast-action"]')).toBeNull();
    });
  });

  describe("the copy toasts", () => {
    it("a note goes into the text: the size, the Max depth", () => {
      const { view } = renderToast(toast({ id: "copied", note: "1.5 MB" }));
      expect(screen.getByRole("status")).toHaveTextContent("Copied (1.5 MB).");
      view.rerender(
        <Toast
          toast={toast({ id: "copied-incomplete", note: "4" })}
          onClose={vi.fn()}
          onHide={vi.fn()}
        />,
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        "parts deeper than Max depth (4) were not sent",
      );
    });

    it("without a note, Copied is just that", () => {
      renderToast(toast({ id: "copied" }));
      expect(screen.getByRole("status")).toHaveTextContent("Copied.");
      expect(screen.getByRole("status")).not.toHaveTextContent("(");
      expect(screen.getByRole("button", { name: "Don’t show again" })).toBeInTheDocument();
    });

    it("a failed copy cannot be silenced, and shows in the error colours (negative)", () => {
      renderToast(toast({ id: "copy-failed" }));
      expect(screen.queryByRole("button", { name: "Don’t show again" })).toBeNull();
      expect(screen.getByRole("status").className).toContain("border-error-500");
    });
  });
});
