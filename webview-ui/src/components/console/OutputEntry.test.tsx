import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { OutputEntry, STOP_WAITING_AFTER_MS } from "./OutputEntry";
import type { UiConsoleEntry } from "../../hooks/console-entries";

/**
 * Tinted only when the panel shows every engine at once (showEngineTag={true}, from displayFilter
 * === "all").
 */

function makeEntry(engine: "uxp" | "extendscript"): UiConsoleEntry {
  return {
    requestId: "r1",
    engine,
    input: "1 + 1",
    timestamp: 0,
    result: {
      requestId: "r1",
      engine,
      ok: true,
      result: { dataType: "NUMBER", response: 2 },
      logs: [],
      durationMs: 1,
    },
  };
}

describe("OutputEntry engine tag tinting", () => {
  it("renders a neutral (untinted) tag when showEngineTag is false", () => {
    render(<OutputEntry entry={makeEntry("extendscript")} showEngineTag={false} />);
    const tag = screen.getByText("ES");
    expect(tag.className).toContain("text-text-700");
    expect(tag.className).not.toContain("engine-es");
  });

  it("renders a neutral tag when showEngineTag is omitted (default)", () => {
    render(<OutputEntry entry={makeEntry("uxp")} />);
    const tag = screen.getByText("UXP");
    expect(tag.className).toContain("text-text-700");
    expect(tag.className).not.toContain("engine-uxp");
  });

  it("tints the ExtendScript tag with the ES token only when showEngineTag is true", () => {
    render(<OutputEntry entry={makeEntry("extendscript")} showEngineTag />);
    const tag = screen.getByText("ES");
    expect(tag.className).toContain("text-engine-es-500");
    expect(tag.className).not.toContain("text-text-700");
  });

  it("tints the UXP tag with the UXP token only when showEngineTag is true", () => {
    render(<OutputEntry entry={makeEntry("uxp")} showEngineTag />);
    const tag = screen.getByText("UXP");
    expect(tag.className).toContain("text-engine-uxp-500");
    expect(tag.className).not.toContain("text-text-700");
  });

  it("never renders an engine tag for a UI-only system entry (sys-*)", () => {
    const sys: UiConsoleEntry = {
      requestId: "sys-1",
      engine: "extendscript",
      input: ":help",
      timestamp: 0,
      result: {
        requestId: "sys-1",
        engine: "extendscript",
        ok: true,
        result: { dataType: "UKN", response: "help text" },
        logs: [],
        durationMs: 0,
      },
    };
    render(<OutputEntry entry={sys} showEngineTag />);
    expect(screen.queryByText("ES")).not.toBeInTheDocument();
  });

  it("keeps the full 'InDesign may be unresponsive' wording on a running ES entry", () => {
    const running: UiConsoleEntry = {
      requestId: "r2",
      engine: "extendscript",
      input: "while (true) {}",
      timestamp: 0,
    };
    render(<OutputEntry entry={running} />);
    expect(screen.getByText(/running…/)).toHaveTextContent("running… InDesign may be unresponsive");
  });

  it("omits the InDesign warning for a running UXP entry", () => {
    const running: UiConsoleEntry = {
      requestId: "r3",
      engine: "uxp",
      input: "await slowThing()",
      timestamp: 0,
    };
    render(<OutputEntry entry={running} />);
    expect(screen.getByText(/running…/)).toHaveTextContent("running…");
    expect(screen.queryByText(/unresponsive/)).not.toBeInTheDocument();
  });
});

/**
 * test/support/panel.ts waits on data-state and reads the data-part blocks. Renaming them breaks
 * that runner silently, so they are pinned here.
 */
describe("OutputEntry test hooks", () => {
  it("marks a finished entry ok with its result block", () => {
    const { container } = render(<OutputEntry entry={makeEntry("uxp")} />);
    const el = container.querySelector("[data-entry]") as HTMLElement;
    expect(el.dataset.entry).toBe("r1");
    expect(el.dataset.engine).toBe("uxp");
    expect(el.dataset.state).toBe("ok");
    expect(el.querySelector('[data-part="result"]')).not.toBeNull();
  });

  it("marks a pending entry running", () => {
    const entry = { ...makeEntry("extendscript"), result: undefined };
    const { container } = render(<OutputEntry entry={entry} />);
    expect((container.querySelector("[data-entry]") as HTMLElement).dataset.state).toBe("running");
  });

  it("marks a failed entry error with its error block", () => {
    const base = makeEntry("extendscript");
    const entry: UiConsoleEntry = {
      ...base,
      result: {
        ...base.result!,
        ok: false,
        result: undefined,
        error: { dataType: "ERROR", response: { name: "Error", message: "boom" } },
      },
    };
    const { container } = render(<OutputEntry entry={entry} />);
    const el = container.querySelector("[data-entry]") as HTMLElement;
    expect(el.dataset.state).toBe("error");
    expect(el.querySelector('[data-part="error"]')).not.toBeNull();
  });
});

describe("OutputEntry log-level markers", () => {
  function logRow(level: "log" | "info" | "warn" | "error") {
    const entry = makeEntry("uxp");
    if (entry.result?.ok) {
      entry.result.logs = [{ level, parts: [{ dataType: "STRING", response: "hi" }] }];
    }
    const { container } = render(<OutputEntry entry={entry} showEngineTag={false} />);
    return container.querySelector('[data-part="log"]')!;
  }

  it("error is a filled circle with a cut-out glyph", () => {
    const svg = logRow("error").querySelector("svg")!;
    expect(svg.getAttribute("fill")).toBe("currentColor");
    expect(svg.querySelector("path")!.getAttribute("fill-rule")).toBe("evenodd");
    expect(svg.querySelector("path")!.getAttribute("d")).toMatch(/^M1 12a11 11/);
  });

  it("warn is a filled triangle with a cut-out glyph", () => {
    const svg = logRow("warn").querySelector("svg")!;
    expect(svg.getAttribute("fill")).toBe("currentColor");
    expect(svg.querySelector("path")!.getAttribute("fill-rule")).toBe("evenodd");
    expect(svg.querySelector("path")!.getAttribute("d")).toMatch(/^M10.29 2.86/);
  });

  it.each(["log", "info"] as const)("%s is an outline info mark, no hole", (level) => {
    const svg = logRow(level).querySelector("svg")!;
    expect(svg.getAttribute("fill")).toBe("none");
    expect(svg.querySelector("path")!.hasAttribute("fill-rule")).toBe(false);
    expect(svg.querySelector("circle")).not.toBeNull();
    expect(svg.querySelector("path")!.getAttribute("d")).toBe("M12 11v6M12 7.5h.01");
  });
});

describe("an agent's entry", () => {
  it("is marked with the agent's client, as text", () => {
    const entry = {
      ...makeEntry("uxp"),
      origin: { kind: "agent", client: "claude-code" },
    } as const;
    const { container } = render(<OutputEntry entry={entry} />);
    const mark = container.querySelector("[data-origin=agent]")!;
    expect(mark.textContent).toBe("claude-code");
    expect(mark.querySelector("[aria-label=agent]")).not.toBeNull();
    expect(mark.querySelector("[data-part=sandbox]")).toBeNull();
    expect(mark.getAttribute("title")).toBe("Run by an AI agent: claude-code");
  });

  it("the user's entry has no mark (negative)", () => {
    const { container } = render(<OutputEntry entry={makeEntry("uxp")} />);
    expect(container.querySelector("[data-origin]")).toBeNull();
  });

  it("a sandbox run says it ran on a copy; an ordinary agent run does not (negative)", () => {
    const boxed = {
      ...makeEntry("uxp"),
      origin: { kind: "agent", client: "claude-code", sandbox: true },
    } as const;
    const { container } = render(<OutputEntry entry={boxed} />);
    const mark = container.querySelector("[data-origin=agent]")!;
    expect(mark.textContent).toBe("claude-code");
    expect(mark.querySelector("[data-part=sandbox]")!.getAttribute("aria-label")).toBe(
      "sandbox: your document was not touched",
    );
    expect(mark.getAttribute("data-sandbox")).toBe("true");
    expect(mark.getAttribute("title")).toBe(
      "Run by an AI agent on a hidden copy of the document, closed after: claude-code",
    );
    const plain = render(
      <OutputEntry
        entry={{ ...makeEntry("uxp"), origin: { kind: "agent", client: "claude-code" } }}
      />,
    );
    expect(plain.container.querySelector("[data-sandbox]")).toBeNull();
  });

  it("an agent run without a client name still shows its icons (negative)", () => {
    const entry = {
      ...makeEntry("uxp"),
      origin: { kind: "agent", client: "", sandbox: true },
    } as const;
    const { container } = render(<OutputEntry entry={entry} />);
    const mark = container.querySelector("[data-origin=agent]")!;
    expect(mark.querySelector("[aria-label=agent]")).not.toBeNull();
    expect(mark.querySelector("[data-part=sandbox]")).not.toBeNull();
    expect(mark.textContent).toBe("");
  });

  it("a hostile name stays text", () => {
    const entry = {
      ...makeEntry("uxp"),
      origin: { kind: "agent", client: "<b>bold</b>" },
    } as const;
    const { container } = render(<OutputEntry entry={entry} />);
    expect(container.querySelector("b")).toBeNull();
  });
});

describe("Stop waiting on a long UXP run", () => {
  const running = (engine: "uxp" | "extendscript", timestamp: number): UiConsoleEntry => ({
    requestId: "r9",
    engine,
    input: "await new Promise(() => {})",
    timestamp,
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("appears once the run has gone STOP_WAITING_AFTER_MS, and names its run", () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    render(<OutputEntry entry={running("uxp", Date.now())} onStopWaiting={stop} />);
    expect(screen.queryByRole("button", { name: "Stop waiting" })).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(STOP_WAITING_AFTER_MS);
    });
    fireEvent.click(screen.getByRole("button", { name: "Stop waiting" }));
    expect(stop).toHaveBeenCalledWith("r9");
  });

  it("an entry restored long after it started shows it at once", () => {
    render(<OutputEntry entry={running("uxp", 0)} onStopWaiting={() => {}} />);
    expect(screen.getByRole("button", { name: "Stop waiting" })).toBeInTheDocument();
  });

  it("never on an ExtendScript run, a finished one, or without a handler (negative)", () => {
    const { rerender } = render(
      <OutputEntry entry={running("extendscript", 0)} onStopWaiting={() => {}} />,
    );
    expect(screen.queryByRole("button", { name: "Stop waiting" })).not.toBeInTheDocument();
    rerender(<OutputEntry entry={makeEntry("uxp")} onStopWaiting={() => {}} />);
    expect(screen.queryByRole("button", { name: "Stop waiting" })).not.toBeInTheDocument();
    rerender(<OutputEntry entry={running("uxp", 0)} />);
    expect(screen.queryByRole("button", { name: "Stop waiting" })).not.toBeInTheDocument();
  });

  it("an abandoned result is a state line in its own words, not an error", () => {
    const message = "Stopped waiting for this command. It may still be running in InDesign.";
    const entry: UiConsoleEntry = {
      ...running("uxp", 0),
      result: {
        requestId: "r9",
        engine: "uxp",
        ok: false,
        abandoned: true,
        error: { dataType: "ERROR", response: { name: "Error", message: `${message} (host)` } },
        logs: [],
        durationMs: 30_000,
      },
    };
    const { container } = render(<OutputEntry entry={entry} onStopWaiting={() => {}} />);
    expect(container.querySelector("[data-state]")).toHaveAttribute("data-state", "abandoned");
    expect(container.querySelector("[data-part='abandoned']")).toHaveTextContent(
      `${message} (host)`,
    );
    expect(container.querySelector("[data-part='error']")).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop waiting" })).not.toBeInTheDocument();
  });

  it("an abandoned result without a message still says so (negative)", () => {
    const entry: UiConsoleEntry = {
      ...running("uxp", 0),
      result: {
        requestId: "r9",
        engine: "uxp",
        ok: false,
        abandoned: true,
        logs: [],
        durationMs: 0,
      },
    };
    const { container } = render(<OutputEntry entry={entry} />);
    expect(container.querySelector("[data-part='abandoned']")?.textContent).toMatch(
      /^Stopped waiting for this command/,
    );
  });
});
