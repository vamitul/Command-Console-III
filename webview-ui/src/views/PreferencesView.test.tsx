import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { PreferencesView } from "./PreferencesView";
import { DEFAULT_SETTINGS } from "../../../types/guards";
import type { ConsoleSettings } from "../../../types/messages";

/** Messages arrive as UXP delivers them, through the real client bridge. */

let sent: Array<{ action: string; payload: unknown }>;
const actions = () => sent.map((m) => m.action);

function fromHost(action: string, payload: unknown) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { action, payload } }));
  });
}

const stored: ConsoleSettings = { ...DEFAULT_SETTINGS, fontSize: 18, engine: "uxp" };

beforeEach(() => {
  sent = [];
  (window as unknown as { uxpHost: unknown }).uxpHost = {
    postMessage: (m: { action: string; payload: unknown }) => sent.push(m),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  delete document.body.dataset.theme;
});

afterEach(() => {
  delete (window as unknown as { uxpHost?: unknown }).uxpHost;
  vi.restoreAllMocks();
});

describe("PreferencesView", () => {
  it("asks for its init once its receivers exist, and shows an empty page until it comes", () => {
    const { container } = render(<PreferencesView />);
    expect(actions()).toEqual(["PREFS_READY"]);
    expect(container.querySelector("input, button")).toBeNull(); // No loading text
    expect(container.textContent).toBe("");
  });

  it("PREFS_INIT shows the settings on the category it names", () => {
    render(<PreferencesView />);
    fromHost("PREFS_INIT", { settings: { ...stored, maxDepth: 9 }, category: "memory" });
    expect((screen.getByLabelText("Max depth") as HTMLInputElement).value).toBe("9");
    expect(document.querySelector("[aria-current=page]")?.textContent).toBe("Memory");
  });

  it("an unknown category falls back to General; bad fields are repaired, not fatal (negative)", () => {
    render(<PreferencesView />);
    fromHost("PREFS_INIT", {
      settings: { ...stored, fontSize: "big", maxDepth: 99 },
      category: "x",
    });
    expect((screen.getByLabelText("Font size") as HTMLInputElement).value).toBe("14");
    expect(document.querySelector("[aria-current=page]")?.textContent).toBe("General");
  });

  it.for([null, "nope", 7, undefined])(
    "a malformed PREFS_INIT (%j) shows nothing and does not throw (negative)",
    (payload) => {
      const { container } = render(<PreferencesView />);
      expect(() => fromHost("PREFS_INIT", payload)).not.toThrow();
      expect(container.querySelector("input")).toBeNull();
    },
  );

  it("a second PREFS_INIT does not overwrite an edit (StrictMode asks twice)", () => {
    render(
      <StrictMode>
        <PreferencesView />
      </StrictMode>,
    );
    expect(actions().filter((a) => a === "PREFS_READY").length).toBeGreaterThanOrEqual(1);
    fromHost("PREFS_INIT", { settings: stored, category: "general" });
    const input = screen.getByLabelText("Font size") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "20" } });
    fireEvent.blur(input);
    fromHost("PREFS_INIT", { settings: stored, category: "general" });
    expect((screen.getByLabelText("Font size") as HTMLInputElement).value).toBe("20");
  });

  it("OK sends PREFS_COMMIT with the draft and the page", () => {
    render(<PreferencesView />);
    fromHost("PREFS_INIT", { settings: stored, category: "memory" });
    const input = screen.getByLabelText("Max depth") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "7" } });
    fireEvent.blur(input);
    sent = [];
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(sent).toEqual([
      {
        action: "PREFS_COMMIT",
        payload: { settings: { ...stored, maxDepth: 7 }, category: "memory" },
      },
    ]);
  });

  it("Cancel sends PREFS_CANCEL with the page and no settings", () => {
    render(<PreferencesView />);
    fromHost("PREFS_INIT", { settings: stored, category: "general" });
    fireEvent.click(screen.getByRole("button", { name: "UXP Init" }));
    sent = [];
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(sent).toEqual([{ action: "PREFS_CANCEL", payload: { category: "uxp" } }]);
  });

  it("the theme follows the host; an unknown one is ignored (negative)", () => {
    render(<PreferencesView />);
    fromHost("THEME_CHANGED", "light");
    expect(document.body.dataset.theme).toBe("light");
    fromHost("THEME_CHANGED", "neon");
    expect(document.body.dataset.theme).toBe("light");
  });

  it("everything it sends survives JSON", () => {
    render(<PreferencesView />);
    fromHost("PREFS_INIT", { settings: stored, category: "general" });
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    for (const m of sent)
      expect(JSON.parse(JSON.stringify(m.payload ?? null))).toEqual(m.payload ?? null);
  });
});

describe("PreferencesView: Load and Save", () => {
  const withScript = { ...stored, initScripts: { uxp: "const mine = 1;", extendscript: "" } };
  const opened = () => {
    render(<PreferencesView />);
    fromHost("PREFS_INIT", { settings: withScript, category: "uxp" });
    sent = [];
  };
  const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
  const committed = () => {
    sent = [];
    fireEvent.click(button("OK"));
    return (sent[0].payload as { settings: ConsoleSettings }).settings;
  };

  it("Load sends PREFS_LOAD_INIT with the engine only, and the buttons wait for the answer", () => {
    opened();
    fireEvent.click(button("Load…"));
    expect(sent).toEqual([{ action: "PREFS_LOAD_INIT", payload: { engine: "uxp" } }]);
    expect(button("Load…").disabled).toBe(true);
  });

  it("the answer's text replaces that engine's script in the draft, and the buttons come back", async () => {
    opened();
    fireEvent.click(button("Load…"));
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            action: "PREFS_FILE_DONE",
            payload: { engine: "uxp", text: "const loaded = 2;" },
          },
        }),
      );
    });
    expect(button("Load…").disabled).toBe(false);
    expect(committed().initScripts).toEqual({ uxp: "const loaded = 2;", extendscript: "" });
  });

  it("Save sends the script's text", () => {
    opened();
    fireEvent.click(button("Save…"));
    expect(sent).toEqual([
      { action: "PREFS_SAVE_INIT", payload: { engine: "uxp", text: "const mine = 1;" } },
    ]);
  });

  it("a failed step's message shows; the draft is kept", async () => {
    opened();
    fireEvent.click(button("Load…"));
    await act(async () => {
      fromHost("PREFS_FILE_DONE", { engine: "uxp", notice: "Could not load: x" });
    });
    expect(document.querySelector('[data-part="notice"]')?.textContent).toBe("Could not load: x");
    expect(committed().initScripts.uxp).toBe("const mine = 1;");
  });

  it.for([7, "", null, { a: 1 }])(
    "a notice that is not text (%j) shows no line (negative)",
    async (notice) => {
      opened();
      fireEvent.click(button("Load…"));
      await act(async () => {
        fromHost("PREFS_FILE_DONE", { engine: "uxp", notice });
      });
      expect(document.querySelector('[data-part="notice"]')).toBeNull();
    },
  );

  it.for([
    ["unasked", null],
    ["for the other engine", { engine: "extendscript", text: "x" }],
    ["not an object", "x"],
  ] as const)("an answer %s changes nothing (negative)", async ([label, payload]) => {
    opened();
    if (label !== "unasked") fireEvent.click(button("Load…"));
    await act(async () => {
      fromHost("PREFS_FILE_DONE", payload ?? { engine: "uxp", text: "x" });
    });
    expect(button("Load…").disabled).toBe(label !== "unasked");
    expect(committed().initScripts.uxp).toBe("const mine = 1;");
  });

  it("Cancel after a load sends no settings: the loaded text is dropped", async () => {
    opened();
    fireEvent.click(button("Load…"));
    await act(async () => {
      fromHost("PREFS_FILE_DONE", { engine: "uxp", text: "const loaded = 1;" });
    });
    sent = [];
    fireEvent.click(button("Cancel"));
    expect(sent).toEqual([{ action: "PREFS_CANCEL", payload: { category: "uxp" } }]);
  });
});
