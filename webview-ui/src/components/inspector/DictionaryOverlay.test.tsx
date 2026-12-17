import { describe, expect, it, vi } from "vite-plus/test";
import { fireEvent, render, screen } from "@testing-library/react";
import { DictionaryOverlay } from "./DictionaryOverlay";

const props = { readError: null, onRetry: () => {}, onRegenerate: () => {} };

describe("DictionaryOverlay", () => {
  it("covers the panel while generating, with the progress", () => {
    render(
      <DictionaryOverlay {...props} status={{ state: "generating", done: 250, total: 1100 }} />,
    );
    const dialog = screen.getByRole("dialog", { name: "Scripting dictionary" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("250");
    expect(bar.getAttribute("aria-valuemax")).toBe("1100");
    expect(dialog.textContent).toContain("250 of 1,100 classes");
  });

  it.for([
    null,
    { state: "checking" },
    {
      state: "ready",
      url: null,
      appVersion: "21",
      domName: "21.4",
      domTime: "",
      classListHash: "a",
      classes: 1,
      stale: false,
    },
  ] as const)("shows nothing for %j: the quick check never flashes", (status) => {
    const { container } = render(<DictionaryOverlay {...props} status={status} />);
    expect(container.innerHTML).toBe("");
  });

  it("a failure shows its message with Retry and Close; Close lets the Console back", () => {
    const onRetry = vi.fn();
    const { container } = render(
      <DictionaryOverlay
        {...props}
        onRetry={onRetry}
        status={{ state: "failed", message: "doScript: modal dialog is active" }}
      />,
    );
    expect(screen.getByRole("dialog").textContent).toContain("doScript: modal dialog is active");
    const retry = screen.getByRole("button", { name: "Retry" });
    // White reads on accent-600 in every theme (4.5:1); accent-500 measured 2.8:1 in darkest.
    expect(retry).toHaveClass("bg-accent-600", "text-on-accent-500");
    expect(retry).not.toHaveClass("bg-accent-500");
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(container.innerHTML).toBe("");
  });

  it("a page that could not read the dictionary offers to generate it again", () => {
    const onRegenerate = vi.fn();
    render(
      <DictionaryOverlay
        {...props}
        onRegenerate={onRegenerate}
        readError="The scripting dictionary could not be read."
        status={{
          state: "ready",
          url: null,
          appVersion: "21",
          domName: "21.4",
          domTime: "",
          classListHash: "a",
          classes: 1,
          stale: false,
        }}
      />,
    );
    const again = screen.getByRole("button", { name: "Generate again" });
    // White reads on accent-600 in every theme (4.5:1); accent-500 measured 2.8:1 in darkest.
    expect(again).toHaveClass("bg-accent-600", "text-on-accent-500");
    expect(again).not.toHaveClass("bg-accent-500");
    fireEvent.click(again);
    expect(onRegenerate).toHaveBeenCalledTimes(1);
  });

  it("a new failure after a closed one shows again", () => {
    const { rerender } = render(
      <DictionaryOverlay {...props} status={{ state: "failed", message: "first" }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    rerender(<DictionaryOverlay {...props} status={{ state: "generating", done: 0, total: 2 }} />);
    rerender(<DictionaryOverlay {...props} status={{ state: "failed", message: "first" }} />);
    expect(screen.getByRole("dialog").textContent).toContain("first");
  });

  it("is modal: it takes focus, Retry when it failed, and Escape closes a failure", () => {
    const onShown = vi.fn();
    const { container } = render(
      <DictionaryOverlay {...props} onShown={onShown} status={{ state: "failed", message: "x" }} />,
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Retry" }));
    expect(onShown).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(container.innerHTML).toBe("");
    expect(onShown).toHaveBeenLastCalledWith(false);
  });

  it("while generating it focuses itself; Escape does not close it (negative)", () => {
    render(<DictionaryOverlay {...props} status={{ state: "generating", done: 1, total: 2 }} />);
    const dialog = screen.getByRole("dialog");
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("says it does not show when there is nothing to show (negative)", () => {
    const onShown = vi.fn();
    render(<DictionaryOverlay {...props} onShown={onShown} status={null} />);
    expect(onShown).toHaveBeenLastCalledWith(false);
  });
});
