import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CopyMenuProvider } from "./CopyMenu";
import { OutputEntry } from "./OutputEntry";
import { ValueTree } from "./ValueTree";
import type { Envelope, ExecuteLogEntry } from "../../../../types/messages";
import type { UiConsoleEntry } from "../../hooks/console-entries";

const S = (response: string): Envelope => ({ dataType: "STRING", response });
const N = (response: number): Envelope => ({ dataType: "NUMBER", response });
const NTD: Envelope = { dataType: "NTD", response: "NESTING TOO DEEP" };
const TREE: Envelope = {
  dataType: "OBJECT",
  response: { name: S("doc"), inner: { dataType: "OBJECT", response: { deep: N(7) } } },
};
const FILE: Envelope = { dataType: "FILE", response: "C:\\Users\\vlad\\a b.txt" };

let written: string[];
let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  written = [];
  writeText = vi.fn((t: string) => {
    written.push(t);
    return Promise.resolve();
  });
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
});
afterEach(() => vi.unstubAllGlobals());

function withMenu(node: React.ReactNode, maxDepth = 4) {
  const onToast = vi.fn();
  const view = render(
    <CopyMenuProvider maxDepth={maxDepth} onToast={onToast}>
      {node}
    </CopyMenuProvider>,
  );
  return { onToast, view };
}

const menu = () => screen.queryByRole("menu");
const items = () =>
  within(screen.getByRole("menu"))
    .getAllByRole("menuitem")
    .map((b) => b.textContent);

function entry(over: Partial<UiConsoleEntry["result"]> & { logs?: ExecuteLogEntry[] }) {
  const e: UiConsoleEntry = {
    requestId: "r1",
    engine: "uxp",
    input: "x",
    timestamp: 0,
    result: { requestId: "r1", engine: "uxp", ok: true, logs: [], durationMs: 1, ...over },
  };
  return <OutputEntry entry={e} />;
}

describe("the copy menu: what it offers", () => {
  it("a tree's root: text and JSON, no path items", () => {
    withMenu(<ValueTree env={TREE} />);
    fireEvent.contextMenu(screen.getByRole("button"));
    expect(items()).toEqual(["Copy as text", "Copy as JSON"]);
  });

  it("a File: the three path items as well", () => {
    withMenu(<ValueTree env={FILE} />);
    fireEvent.contextMenu(screen.getByText("File"));
    expect(items()).toEqual([
      "Copy as text",
      "Copy as JSON",
      "Copy as native path",
      "Copy as escaped path",
      "Copy as ExtendScript path",
    ]);
  });

  it("a log part offers the whole line too; the line itself only its own two", () => {
    withMenu(entry({ logs: [{ level: "log", parts: [S("doc:"), N(1)] }] }));
    fireEvent.contextMenu(screen.getByText('"doc:"'));
    expect(items()).toEqual([
      "Copy as text",
      "Copy as JSON",
      "Copy log line as text",
      "Copy log line as JSON",
    ]);
    fireEvent.keyDown(document, { key: "Escape" });
    const line = document.querySelector<HTMLElement>('[data-part="log"]')!;
    fireEvent.contextMenu(line);
    expect(items()).toEqual(["Copy as text", "Copy as JSON"]);
  });

  it("a result's value outside any log offers no log line items (negative)", () => {
    withMenu(entry({ result: N(2) }));
    fireEvent.contextMenu(screen.getByText("2"));
    expect(items()).toEqual(["Copy as text", "Copy as JSON"]);
  });

  it("Copy selection comes first when text is selected in the output", () => {
    withMenu(<ValueTree env={S("hello world")} />);
    const text = screen.getByText('"hello world"');
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.contextMenu(text);
    expect(items()[0]).toBe("Copy selection");
    window.getSelection()!.removeAllRanges();
  });

  it("a right-click on the output that no row takes, with nothing selected: no menu (negative)", () => {
    const { view } = withMenu(<div data-testid="gap">gap</div>);
    const e = fireEvent.contextMenu(screen.getByTestId("gap"));
    expect(e).toBe(false); // the native menu is stopped
    expect(menu()).toBeNull();
    view.unmount();
  });

  it("outside a provider a row has no menu (negative)", () => {
    render(<ValueTree env={TREE} />);
    expect(document.querySelector("[data-copy]")).toBeNull();
    fireEvent.contextMenu(screen.getByRole("button"));
    expect(menu()).toBeNull();
  });
});

describe("the copy menu: what it copies", () => {
  it("a nested node, collapsed, copies its whole subtree as text", async () => {
    const { onToast } = withMenu(<ValueTree env={TREE} />);
    await userEvent.click(screen.getByRole("button")); // expand the root; `inner` stays closed
    fireEvent.contextMenu(screen.getByText("inner:"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy as text" }));
    await waitFor(() => expect(written).toEqual(["Object\n  deep: 7"]));
    expect(onToast).toHaveBeenCalledWith("copied", undefined);
    expect(menu()).toBeNull();
  });

  it("JSON and the three path forms of a File", async () => {
    withMenu(<ValueTree env={FILE} />);
    for (const name of [
      "Copy as JSON",
      "Copy as native path",
      "Copy as escaped path",
      "Copy as ExtendScript path",
    ]) {
      fireEvent.contextMenu(screen.getByText("File"));
      await userEvent.click(screen.getByRole("menuitem", { name }));
    }
    await waitFor(() => expect(written).toHaveLength(4));
    expect(written).toEqual([
      '"C:\\\\Users\\\\vlad\\\\a b.txt"',
      "C:\\Users\\vlad\\a b.txt",
      '"C:\\\\Users\\\\vlad\\\\a b.txt"',
      "/C/Users/vlad/a b.txt",
    ]);
  });

  it("a thrown error copies with its line and stack", async () => {
    const err: Envelope = {
      dataType: "ERROR",
      response: { name: "Error", message: "boom", line: 2, stack: "at f" },
    };
    withMenu(entry({ ok: false, error: err }));
    fireEvent.contextMenu(screen.getByText("Error"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy as text" }));
    await waitFor(() => expect(written).toEqual(["Error: boom (line 2)\nat f"]));
  });

  it("a whole log line: its parts joined by a space", async () => {
    withMenu(entry({ logs: [{ level: "warn", parts: [S("doc:"), N(1)] }] }));
    fireEvent.contextMenu(screen.getByText('"doc:"'));
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy log line as text" }));
    await waitFor(() => expect(written).toEqual(["doc: 1"]));
  });

  it("Copy selection copies the selected text", async () => {
    withMenu(<ValueTree env={S("hello world")} />);
    const text = screen.getByText('"hello world"');
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.contextMenu(text);
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy selection" }));
    await waitFor(() => expect(written).toEqual(['"hello world"']));
    window.getSelection()!.removeAllRanges();
  });
});

describe("the copy menu: its toasts", () => {
  it("a Max depth cut raises the incomplete toast, naming the depth", async () => {
    const { onToast } = withMenu(
      <ValueTree env={{ dataType: "OBJECT", response: { a: NTD } }} />,
      6,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy as JSON" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("copied-incomplete", "6"));
    expect(written[0]).toContain("Max depth (6)");
  });

  it("above 1 MB the confirmation names the size", async () => {
    const { onToast } = withMenu(<ValueTree env={S("x".repeat(1.5 * 1024 * 1024))} />);
    fireEvent.contextMenu(document.querySelector("[data-copy]")!);
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy as text" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("copied", "1.5 MB"));
  });

  it("a failed clipboard write raises the failure toast, not Copied (negative)", async () => {
    writeText.mockImplementation(() => Promise.reject(new Error("denied")));
    document.execCommand = vi.fn(() => false);
    const { onToast } = withMenu(<ValueTree env={N(1)} />);
    fireEvent.contextMenu(screen.getByText("1"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy as text" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("copy-failed"));
    expect(onToast).not.toHaveBeenCalledWith("copied", undefined);
  });
});

describe("the copy menu: the keyboard", () => {
  it("Shift+F10 on a focused row opens it, focus on its first item; Escape gives focus back", () => {
    withMenu(<ValueTree env={TREE} />);
    const row = screen.getByRole("button");
    row.focus();
    fireEvent.keyDown(row, { key: "F10", shiftKey: true });
    expect(document.activeElement).toBe(screen.getAllByRole("menuitem")[0]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("Copy as JSON");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it("the Menu key opens it on a leaf row, which a click can focus", () => {
    withMenu(<ValueTree env={N(3)} />);
    const row = document.querySelector<HTMLElement>("[data-copy]")!;
    expect(row.tabIndex).toBe(-1);
    fireEvent.keyDown(row, { key: "ContextMenu" });
    expect(menu()).not.toBeNull();
  });

  it("F10 without Shift does nothing (negative)", () => {
    withMenu(<ValueTree env={N(3)} />);
    fireEvent.keyDown(document.querySelector("[data-copy]")!, { key: "F10" });
    expect(menu()).toBeNull();
  });

  it("a click outside closes it without copying", async () => {
    withMenu(<ValueTree env={N(3)} />);
    fireEvent.contextMenu(screen.getByText("3"));
    fireEvent.pointerDown(document.body);
    expect(menu()).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  });
});
