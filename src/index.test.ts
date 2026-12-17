import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

/**
 * show() runs on every hide/show cycle and must hook the webview's loadstop only once; a loadComm
 * that throws must not escape the loadstop listener.
 */
const h = vi.hoisted(() => ({
  config: null as any,
  loadComm: vi.fn(),
  openExternal: vi.fn(),
  restoreDock: vi.fn(),
}));

vi.mock("uxp", () => ({
  entrypoints: { setup: (c: unknown) => (h.config = c) },
  shell: { openExternal: h.openExternal },
}));
vi.mock("./main", () => ({ loadComm: h.loadComm }));
vi.mock("./dock", () => ({ restoreDock: h.restoreDock }));

const panel = () => h.config.panels["eu.krommatine.command-console.panel"];

let webview: HTMLElement;

beforeEach(async () => {
  vi.resetModules();
  h.loadComm.mockReset();
  h.restoreDock.mockReset();
  document.body.innerHTML = "";
  webview = document.createElement("div");
  webview.id = "webview";
  document.body.appendChild(webview);
  await import("./index");
});

describe("plugin load", () => {
  it("restores the dock once, after the panel is set up", async () => {
    expect(h.restoreDock).toHaveBeenCalledTimes(1);
    expect(h.config).not.toBeNull();
  });

  it("a throwing restore does not stop the plugin loading (negative)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.resetModules();
    h.config = null;
    h.restoreDock.mockImplementation(() => {
      throw -4058;
    });
    await expect(import("./index")).resolves.toBeDefined();
    expect(h.config).not.toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("panel show()", () => {
  it("wires the bridge on loadstop", () => {
    panel().show();
    webview.dispatchEvent(new Event("loadstop"));
    expect(h.loadComm).toHaveBeenCalledExactlyOnceWith("webview");
  });

  it("a hide/show cycle does not add a second loadstop listener", () => {
    panel().show();
    panel().hide();
    panel().show();
    panel().show();
    webview.dispatchEvent(new Event("loadstop"));
    expect(h.loadComm).toHaveBeenCalledTimes(1);
    webview.dispatchEvent(new Event("loadstop"));
    expect(h.loadComm).toHaveBeenCalledTimes(2);
  });

  it("does nothing when the webview element is missing", () => {
    webview.remove();
    expect(() => panel().show()).not.toThrow();
  });

  it("a throwing loadComm does not escape the loadstop listener", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.loadComm.mockImplementation(() => {
      throw new Error("No documents are open.");
    });
    panel().show();
    const ev = new Event("loadstop");
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => errors.push(e.error);
    window.addEventListener("error", onError);
    webview.dispatchEvent(ev);
    window.removeEventListener("error", onError);
    expect(errors).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

// UXP calls the panel's invokeMenu; the page opens through openExternal, so a refused
// open is warned, not an unhandled rejection.
describe("panel menu", () => {
  it("Show Documentation opens the plugin's page on krommatine.eu", () => {
    h.openExternal.mockReset().mockResolvedValue(undefined);
    panel().invokeMenu("eu.krommatine.command-console.panel.help");
    expect(h.openExternal).toHaveBeenCalledExactlyOnceWith(
      "https://www.krommatine.eu/plugins/command-console-iii/",
    );
  });

  it("an unknown menu id opens nothing", () => {
    h.openExternal.mockReset();
    panel().invokeMenu("eu.krommatine.command-console.panel.other");
    expect(h.openExternal).not.toHaveBeenCalled();
  });

  it("a refused open does not escape the menu handler", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.openExternal.mockReset().mockRejectedValue(new Error("Permission denied"));
    expect(() => panel().invokeMenu("eu.krommatine.command-console.panel.help")).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
