import { describe, expect, it, vi } from "vite-plus/test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StatusBar } from "./StatusBar";
import { DEFAULT_SETTINGS } from "../../../../types/guards";
import type { ConsoleSettings } from "../../../../types/messages";

const baseSettings: ConsoleSettings = {
  ...DEFAULT_SETTINGS,
  engine: "extendscript",
  fontSize: 14,
  initScripts: { uxp: "", extendscript: "" },
  undoPerCommand: false,
  transpileBypass: false,
  displayFilter: "extendscript",
};

function renderBar(settings: Partial<ConsoleSettings> = {}) {
  const onToggleEngine = vi.fn();
  const onPersist = vi.fn();
  const onClearHistory = vi.fn();
  render(
    <StatusBar
      settings={{ ...baseSettings, ...settings }}
      onToggleEngine={onToggleEngine}
      onPersist={onPersist}
      onClearHistory={onClearHistory}
    />,
  );
  return { onToggleEngine, onPersist, onClearHistory };
}

describe("StatusBar toggle wiring", () => {
  it("shows the active engine's label and toggles it on click", async () => {
    const { onToggleEngine } = renderBar({ engine: "extendscript" });
    expect(screen.getByTitle("Switch engine")).toHaveTextContent("ExtendScript");
    await userEvent.click(screen.getByTitle("Switch engine"));
    expect(onToggleEngine).toHaveBeenCalledTimes(1);
  });

  it("shows UXP when that's the active engine", () => {
    renderBar({ engine: "uxp" });
    expect(screen.getByTitle("Switch engine")).toHaveTextContent("UXP");
  });

  it("flips transpileBypass on Babel click, leaving everything else untouched", async () => {
    const { onPersist } = renderBar({ transpileBypass: false });
    await userEvent.click(screen.getByTitle(/Babel transpile is ON/));
    expect(onPersist).toHaveBeenCalledWith({ ...baseSettings, transpileBypass: true });
  });

  it("flips undoPerCommand on Undo click", async () => {
    const { onPersist } = renderBar({ undoPerCommand: false });
    await userEvent.click(screen.getByTitle(/Default per-operation undo/));
    expect(onPersist).toHaveBeenCalledWith({ ...baseSettings, undoPerCommand: true });
  });

  it("increases, decreases, and resets font size from the popover", async () => {
    const { onPersist } = renderBar({ fontSize: 14 });
    await userEvent.click(screen.getByTitle("Console font size"));
    await userEvent.click(screen.getByTitle("Increase"));
    expect(onPersist).toHaveBeenLastCalledWith({ ...baseSettings, fontSize: 15 });

    await userEvent.click(screen.getByTitle("Decrease"));
    expect(onPersist).toHaveBeenLastCalledWith({ ...baseSettings, fontSize: 13 });

    await userEvent.click(screen.getByTitle("Reset to 14px"));
    expect(onPersist).toHaveBeenLastCalledWith({ ...baseSettings, fontSize: 14 });
  });

  it("clamps font size to the 8-24 range", async () => {
    const { onPersist } = renderBar({ fontSize: 24 });
    await userEvent.click(screen.getByTitle("Console font size"));
    await userEvent.click(screen.getByTitle("Increase"));
    expect(onPersist).toHaveBeenLastCalledWith({ ...baseSettings, fontSize: 24 });
  });

  it("calls onClearHistory from the status-bar Clear history button", async () => {
    const { onClearHistory } = renderBar();
    await userEvent.click(screen.getByTitle("Clear the input history (:history clear)"));
    expect(screen.getByTitle("Clear the input history (:history clear)")).toHaveTextContent(
      "Clear history",
    );
    expect(onClearHistory).toHaveBeenCalledTimes(1);
  });
});

describe("the agents chip", () => {
  const noop = () => {};
  const bar = (agents: { helperId: string; client: string }[]) =>
    render(
      <StatusBar
        settings={baseSettings}
        agents={agents}
        onToggleEngine={noop}
        onPersist={noop}
        onClearHistory={noop}
      />,
    );

  it("is absent with no agent linked", () => {
    const { container } = bar([]);
    expect(container.querySelector("[data-agents]")).toBeNull();
  });

  it("names the one agent", () => {
    const { container } = bar([{ helperId: "a", client: "claude-code" }]);
    const chip = container.querySelector("[data-agents]")!;
    expect(chip.textContent).toBe("claude-code");
    expect(chip.getAttribute("title")).toBe("AI agents linked: claude-code");
  });

  it("counts several, naming them in its title", () => {
    const { container } = bar([
      { helperId: "a", client: "claude-code" },
      { helperId: "b", client: "cursor" },
    ]);
    const chip = container.querySelector("[data-agents]")!;
    expect(chip.textContent).toBe("2 agents");
    expect(chip.getAttribute("title")).toBe("AI agents linked: claude-code, cursor");
  });

  it("renders a name as text, never markup", () => {
    const { container } = bar([{ helperId: "a", client: "<img src=x onerror=alert(1)>" }]);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-agents]")!.textContent).toContain("<img");
  });
});
