import { describe, expect, it, vi } from "vite-plus/test";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import userEvent from "@testing-library/user-event";
import { domTimeText, PreferencesForm, type FileDone } from "./PreferencesForm";
import { clampCap, clampDepth, clampFontSize, clampInspectorFontSize } from "./ranges";
import { DEFAULT_INSPECTOR_SETTINGS, DEFAULT_SETTINGS } from "../../../../types/guards";
import type {
  ConsoleEngine,
  ConsoleSettings,
  DictionaryStatusMessage,
  PrefsCategory,
} from "../../../../types/messages";

const settings: ConsoleSettings = {
  ...DEFAULT_SETTINGS,
  engine: "extendscript",
  fontSize: 14,
  initScripts: { uxp: "", extendscript: "" },
  undoPerCommand: false,
  transpileBypass: false,
  displayFilter: "uxp",
  maxDepth: 4,
};

function renderForm(s: Partial<ConsoleSettings> = {}, category: PrefsCategory = "general") {
  const onOk = vi.fn();
  const onCancel = vi.fn();
  // A picker that stays up until a test answers it.
  const onFile = vi.fn(
    (_k: "load" | "save", _e: ConsoleEngine, _t: string): Promise<FileDone> =>
      new Promise(() => {}),
  );
  render(
    <PreferencesForm
      initial={{ ...settings, ...s }}
      category={category}
      onOk={onOk}
      onCancel={onCancel}
      onFile={onFile}
    />,
  );
  return { onOk, onCancel, onFile };
}

function editor(label: RegExp): EditorView {
  const content = screen.getByLabelText(label);
  const view = EditorView.findFromDOM(content.closest(".cm-editor") as HTMLElement);
  if (!view) throw new Error("no editor view");
  return view;
}
const setScript = (label: RegExp, text: string) => {
  const view = editor(label);
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }));
};
const docOf = (label: RegExp) => editor(label).state.doc.toString();
const keydown = (el: Element, key: string) =>
  fireEvent.keyDown(el, { key, bubbles: true, cancelable: true });

const page = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const clickOk = () => fireEvent.click(screen.getByRole("button", { name: "OK" }));

function enter(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

function sentSettings(onOk: ReturnType<typeof vi.fn>): ConsoleSettings {
  expect(onOk).toHaveBeenCalledTimes(1);
  return onOk.mock.calls[0][0];
}

describe("PreferencesForm: Max depth", () => {
  it("shows the setting, bounded 1..20", () => {
    renderForm({ maxDepth: 7 }, "memory");
    const input = field("Max depth");
    expect(input.value).toBe("7");
    expect(input.getAttribute("aria-valuemin")).toBe("1");
    expect(input.getAttribute("aria-valuemax")).toBe("20");
    expect(input.placeholder).toBe(""); // CC3-R15
  });

  it("shows the default 4 for settings from before the setting existed", () => {
    const { maxDepth: _, ...older } = settings;
    render(
      <PreferencesForm
        initial={older as ConsoleSettings}
        category="memory"
        onOk={vi.fn()}
        onCancel={vi.fn()}
        onFile={vi.fn()}
      />,
    );
    expect(field("Max depth").value).toBe("4");
  });

  it("an edit is in what OK sends, as the whole settings", () => {
    const { onOk } = renderForm({}, "memory");
    enter(field("Max depth"), "6");
    clickOk();
    expect(onOk).toHaveBeenCalledWith({ ...settings, maxDepth: 6 }, "memory");
  });

  it.for([
    ["0", 1],
    ["-1", 1],
    ["2.5", 3],
    ["21", 20],
    ["1000", 20],
  ] as const)("typed %j sends %j", ([typed, sent]) => {
    const { onOk } = renderForm({ maxDepth: 9 }, "memory");
    enter(field("Max depth"), typed);
    clickOk();
    expect(sentSettings(onOk)).toEqual({ ...settings, maxDepth: sent });
  });

  it.for([
    ["abc", 4],
    ["NaN", 4],
    ["Infinity", 4],
    [" ", 4],
    ["20", 20],
    ["1", 1],
  ] as const)("clampDepth(%j) is %j", ([raw, depth]) => {
    expect(clampDepth(raw)).toBe(depth);
  });
});

describe("PreferencesForm: no placeholders", () => {
  it.for(["general", "memory", "extendscript", "uxp"] as const)(
    "no field on the %s page has placeholder text",
    (category) => {
      const { container } = render(
        <PreferencesForm
          initial={settings}
          category={category}
          onOk={vi.fn()}
          onCancel={vi.fn()}
          onFile={vi.fn()}
        />,
      );
      expect(
        container.querySelectorAll("input, textarea, .cm-content").length,
      ).toBeGreaterThanOrEqual(1);
      expect(container.querySelectorAll("[placeholder]")).toHaveLength(0);
    },
  );

  it("the init-script editors keep their example in the tooltip", () => {
    renderForm({}, "extendscript");
    const tip = () => document.querySelector<HTMLElement>("[data-init-editor]")!.title;
    expect(tip()).toMatch(/var doc = app\.activeDocument;/);
    expect(tip()).not.toMatch(/const /); // ES3 has no const
    expect(docOf(/ExtendScript init script/)).toBe("");
    page("UXP Init");
    // On UXP the command can use the init's const.
    expect(tip()).toMatch(/const doc = app\.activeDocument;/);
  });
});

describe("PreferencesForm: the init scripts", () => {
  it("an edit is in what OK sends, not before", () => {
    const { onOk, onCancel } = renderForm({}, "extendscript");
    setScript(/ExtendScript init script/, "var doc = 1;");
    expect(onOk).not.toHaveBeenCalled();
    page("UXP Init");
    setScript(/UXP init script/, "const u = 2;");
    clickOk();
    expect(onOk).toHaveBeenCalledWith(
      { ...settings, initScripts: { uxp: "const u = 2;", extendscript: "var doc = 1;" } },
      "uxp",
    );
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("Cancel drops an edit: no settings are sent (negative)", () => {
    const { onOk, onCancel } = renderForm({}, "extendscript");
    setScript(/ExtendScript init script/, "var gone = 1;");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOk).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledExactlyOnceWith("extendscript");
  });

  it("an untouched dialog sends the settings it was given", () => {
    const { onOk } = renderForm({ initScripts: { uxp: "a", extendscript: "b" } });
    clickOk();
    expect(sentSettings(onOk)).toEqual({
      ...settings,
      initScripts: { uxp: "a", extendscript: "b" },
    });
  });
});

// The host takes only a positive integer as a cap, and drops the whole settings save otherwise
// (CC3-A06).
describe("PreferencesForm: Max entries and Max history", () => {
  it.for(["Max entries", "Max history"])("%s shows the setting, bounded 10..100000", (label) => {
    renderForm({}, "memory");
    const input = field(label);
    expect(input.value).toBe("10000");
    expect([input.getAttribute("aria-valuemin"), input.getAttribute("aria-valuemax")]).toEqual([
      "10",
      "100000",
    ]);
  });

  it.for([
    ["500", 500],
    ["5", 10],
    ["0", 10],
    ["-3", 10],
    ["100001", 100000],
  ] as const)("Max entries typed %j sends %j", ([typed, sent]) => {
    const { onOk } = renderForm({}, "memory");
    enter(field("Max entries"), typed);
    clickOk();
    expect(sentSettings(onOk)).toEqual({ ...settings, maxEntries: sent });
  });

  it.for(["Max entries", "Max history"])(
    "%s: a fractional value is rounded to an integer",
    { tags: ["regression"] },
    (label) => {
      const { onOk } = renderForm({}, "memory");
      enter(field(label), "250.5");
      clickOk();
      const sent = sentSettings(onOk);
      const cap = label === "Max entries" ? sent.maxEntries : sent.maxHistory;
      expect(cap).toBe(251);
      expect(Number.isInteger(cap)).toBe(true);
    },
  );

  it.for([
    ["abc", 10000],
    [" ", 10000],
    ["Infinity", 10000],
    ["9.4", 10],
    ["99999.6", 100000],
    ["4000", 4000],
  ] as const)("clampCap(%j) is %j", ([raw, cap]) => {
    expect(clampCap(raw)).toBe(cap);
  });
});

describe("PreferencesForm: Font size", () => {
  it.for([
    ["16", 16],
    ["30", 24],
    ["3", 8],
    ["15.6", 16],
  ] as const)("typed %j sends %j", ([typed, sent]) => {
    const { onOk } = renderForm();
    enter(field("Font size"), typed);
    clickOk();
    expect(sentSettings(onOk)).toEqual({ ...settings, fontSize: sent });
  });

  it.for([
    ["", 14],
    ["abc", 14],
    ["8", 8],
    ["24", 24],
    ["7.4", 8],
  ] as const)("clampFontSize(%j) is %j", ([raw, size]) => {
    expect(clampFontSize(raw)).toBe(size);
  });
});

// Committing at every keystroke would turn a cleared field into the default, and the next digit
// would be added to that.
describe("PreferencesForm: typing a number key by key", () => {
  it.for([
    ["general", "Font size", "18"],
    ["memory", "Max entries", "500"],
    ["memory", "Max depth", "12"],
  ] as const)(
    "typing into %s / %s gives what was typed",
    { tags: ["regression"] },
    async ([category, label, typed]) => {
      const { onOk } = renderForm({}, category);
      const input = field(label);
      await userEvent.clear(input);
      await userEvent.type(input, typed);
      expect(input.value).toBe(typed);
      expect(onOk).not.toHaveBeenCalled();
    },
  );

  it("clear, retype 250 and tab away: the draft holds 250, nothing is sent yet", async () => {
    const { onOk } = renderForm({}, "memory");
    const input = field("Max entries");
    await userEvent.clear(input);
    await userEvent.type(input, "250");
    await userEvent.tab();
    expect(input.value).toBe("250");
    expect(onOk).not.toHaveBeenCalled();
    clickOk();
    expect(sentSettings(onOk)).toEqual({ ...settings, maxEntries: 250 });
  });

  it("an empty field reverts on blur to the value it had", async () => {
    renderForm({}, "memory");
    for (const label of ["Max entries", "Max history", "Max depth"]) {
      const input = field(label);
      const was = input.value;
      await userEvent.clear(input);
      expect(input.value).toBe("");
      await userEvent.tab();
      expect(input.value).toBe(was);
    }
  });

  it.for([" ", "abc", "1e", "--3"])(
    "Max depth: blur on %j reverts and OK sends the old value",
    (typed) => {
      const { onOk } = renderForm({}, "memory");
      enter(field("Max depth"), typed);
      expect(field("Max depth").value).toBe("4");
      clickOk();
      expect(sentSettings(onOk).maxDepth).toBe(4);
    },
  );
});

describe("PreferencesForm: OK and Cancel", () => {
  it("OK sends every setting, the engine and the display filter unchanged", () => {
    const { onOk, onCancel } = renderForm({
      hiddenToasts: ["uxp-returned-promise"],
      maxEntries: 500,
    });
    fireEvent.click(screen.getByLabelText("Undo per command"));
    clickOk();
    expect(onOk).toHaveBeenCalledExactlyOnceWith(
      {
        ...settings,
        hiddenToasts: ["uxp-returned-promise"],
        maxEntries: 500,
        undoPerCommand: true,
      },
      "general",
    );
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("Cancel discards the draft: it sends no settings at all (negative)", async () => {
    const { onOk, onCancel } = renderForm();
    enter(field("Font size"), "20");
    fireEvent.click(screen.getByLabelText("Skip transpile (ES)"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOk).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledExactlyOnceWith("general");
  });

  it("a click on a chevron edits the draft, and only OK sends it", () => {
    const { onOk } = renderForm({ fontSize: 14 });
    fireEvent.pointerDown(screen.getByLabelText("Increase Font size"));
    fireEvent.pointerUp(screen.getByLabelText("Increase Font size"));
    expect(field("Font size").value).toBe("15");
    expect(onOk).not.toHaveBeenCalled();
    clickOk();
    expect(sentSettings(onOk).fontSize).toBe(15);
  });
});

describe("PreferencesForm: keys", () => {
  it("Enter is OK: from a checkbox", async () => {
    const { onOk } = renderForm();
    screen.getByLabelText("Undo per command").focus();
    await userEvent.keyboard("{Enter}");
    expect(onOk).toHaveBeenCalledTimes(1);
  });

  it("Enter in a number field commits what was typed and OKs with it, in one key", async () => {
    const { onOk } = renderForm({}, "memory");
    const input = field("Max depth");
    await userEvent.clear(input);
    await userEvent.type(input, "12{Enter}");
    expect(onOk).toHaveBeenCalledTimes(1);
    expect(onOk.mock.calls[0][0].maxDepth).toBe(12);
  });

  it("Enter in an init editor is a newline: it does not OK (negative)", () => {
    const { onOk } = renderForm({}, "uxp");
    const content = screen.getByLabelText(/UXP init script/);
    content.focus();
    setScript(/UXP init script/, "a");
    const view = editor(/UXP init script/);
    act(() => view.dispatch({ selection: { anchor: 1 } }));
    keydown(content, "Enter");
    expect(docOf(/UXP init script/)).toBe("a\n");
    expect(onOk).not.toHaveBeenCalled();
  });

  it("Enter on the Cancel button presses it, not OK (negative)", async () => {
    const { onOk, onCancel } = renderForm();
    screen.getByRole("button", { name: "Cancel" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onOk).not.toHaveBeenCalled();
  });

  it("Esc is Cancel, and sends no settings", async () => {
    const { onOk, onCancel } = renderForm({}, "memory");
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledExactlyOnceWith("memory");
    expect(onOk).not.toHaveBeenCalled();
  });

  it("Esc in an init editor only leaves it; the next Esc cancels (Vlad, 2026-11-26)", async () => {
    const { onCancel } = renderForm({}, "extendscript");
    const content = screen.getByLabelText(/ExtendScript init script/);
    content.focus();
    setScript(/ExtendScript init script/, "long script");
    keydown(content, "Escape");
    expect(onCancel).not.toHaveBeenCalled();
    expect(content.contains(document.activeElement)).toBe(false);
    expect(docOf(/ExtendScript init script/)).toBe("long script");
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("Enter on a select is the select's: it does not OK (negative)", async () => {
    const { onOk } = renderForm();
    const select = screen.getByLabelText("Console font");
    select.focus();
    keydown(select, "Enter");
    expect(onOk).not.toHaveBeenCalled();
  });

  it("Esc with a draft in a number field drops the draft and does not cancel; the next Esc does", async () => {
    const { onOk, onCancel } = renderForm();
    const input = field("Font size");
    await userEvent.clear(input);
    await userEvent.type(input, "20");
    await userEvent.keyboard("{Escape}");
    expect(input.value).toBe("14");
    expect(onCancel).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onOk).not.toHaveBeenCalled();
  });

  it("the first control of the page has focus on load", () => {
    renderForm();
    expect(document.activeElement).toBe(field("Font size"));
  });

  it("the init page focuses its editor", () => {
    renderForm({}, "uxp");
    expect(document.activeElement).toBe(screen.getByLabelText(/UXP init script/));
  });
});

describe("PreferencesForm: restore a default (↺)", () => {
  const restore = (label: string) => screen.queryByLabelText(`Restore default ${label}`);

  it("shows only beside a value that differs from its default", () => {
    renderForm({}, "general");
    expect(restore("Font size")).toBeNull();
    expect(restore("Undo per command")).toBeNull();
    expect(restore("Skip transpile (ES)")).toBeNull();
    page("Memory");
    expect(restore("Max entries")).toBeNull();
    expect(restore("Max history")).toBeNull();
    expect(restore("Max depth")).toBeNull();
  });

  it("appears when a value is edited, and restoring goes back to the default in the draft", () => {
    const { onOk } = renderForm({ fontSize: 18, undoPerCommand: true });
    expect(restore("Font size")).not.toBeNull();
    fireEvent.click(restore("Font size")!);
    expect(field("Font size").value).toBe("14");
    expect(restore("Font size")).toBeNull();
    fireEvent.click(restore("Undo per command")!);
    expect(restore("Undo per command")).toBeNull();
    clickOk();
    expect(sentSettings(onOk)).toEqual({ ...settings, fontSize: 14, undoPerCommand: false });
  });

  it("the memory page's fields each have one", () => {
    const { onOk } = renderForm({ maxEntries: 500, maxHistory: 20, maxDepth: 9 }, "memory");
    for (const label of ["Max entries", "Max history", "Max depth"]) {
      fireEvent.click(restore(label)!);
      expect(restore(label)).toBeNull();
    }
    clickOk();
    expect(sentSettings(onOk)).toEqual({
      ...settings,
      maxEntries: 10000,
      maxHistory: 10000,
      maxDepth: 4,
    });
  });

  it("an edit that lands on the default hides it again (negative)", () => {
    renderForm({ maxDepth: 9 }, "memory");
    expect(restore("Max depth")).not.toBeNull();
    enter(field("Max depth"), "4");
    expect(restore("Max depth")).toBeNull();
  });
});

describe("PreferencesForm: categories", () => {
  it("opens on the page it was given, and lists the six in order", () => {
    renderForm({}, "uxp");
    const buttons = [...document.querySelectorAll<HTMLElement>("[data-category]")];
    expect(buttons.map((b) => b.textContent)).toEqual([
      "General",
      "Memory",
      "Inspector",
      "ExtendScript Init",
      "UXP Init",
      "AI agents",
    ]);
    expect(document.querySelector("[aria-current=page]")?.textContent).toBe("UXP Init");
    expect(screen.getByLabelText(/UXP init script/)).toBeTruthy();
  });

  it("switching shows the other page; the last one is what OK and Cancel report", () => {
    const { onOk, onCancel } = renderForm();
    page("Memory");
    expect(field("Max depth")).toBeTruthy();
    expect(screen.queryByLabelText("Font size")).toBeNull();
    clickOk();
    expect(onOk.mock.calls[0][1]).toBe("memory");
    page("ExtendScript Init");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledWith("extendscript");
  });

  it("an edit made on one page survives a visit to another", () => {
    const { onOk } = renderForm();
    enter(field("Font size"), "20");
    page("Memory");
    page("General");
    expect(field("Font size").value).toBe("20");
    clickOk();
    expect(sentSettings(onOk).fontSize).toBe(20);
  });
});

describe("PreferencesForm: hidden notifications", () => {
  const count = () => document.querySelector('[data-part="hidden-toasts"]')?.textContent;

  it("shows 0 and a disabled Reset when nothing is hidden", () => {
    renderForm({ hiddenToasts: [] });
    expect(count()).toBe("0");
    const reset = screen.getByRole("button", { name: "Reset" }) as HTMLButtonElement;
    expect(reset.disabled).toBe(true);
  });

  it("counts the hidden ones, names them in Reset's tooltip, and Reset empties the draft's list", () => {
    const { onOk } = renderForm({ hiddenToasts: ["uxp-returned-promise"] });
    expect(count()).toBe("1");
    const reset = screen.getByRole("button", { name: "Reset" });
    expect(reset.getAttribute("title")).toContain("A command returns a promise");
    fireEvent.click(reset);
    expect(count()).toBe("0");
    expect(onOk).not.toHaveBeenCalled();
    clickOk();
    expect(onOk.mock.calls[0][0]).toMatchObject({ hiddenToasts: [] });
  });

  it("treats settings from before toasts as none hidden", () => {
    renderForm({ hiddenToasts: undefined });
    expect(count()).toBe("0");
  });
});

describe("PreferencesForm: Format", () => {
  const ES = /ExtendScript init script/;
  const format = () => fireEvent.click(screen.getByRole("button", { name: "Format" }));
  const formatBtn = () => screen.getByRole("button", { name: "Format" }) as HTMLButtonElement;

  it("ExtendScript: formats with no trailing commas and keeps quoted keys", async () => {
    renderForm(
      { initScripts: { uxp: "", extendscript: 'var a={"class":1,b:[1,2,],};f(a,\n b,);' } },
      "extendscript",
    );
    format();
    await waitFor(() => expect(docOf(ES)).toBe('var a = { "class": 1, b: [1, 2] };\nf(a, b);\n'));
  });

  it("UXP: formats modern syntax as it is", async () => {
    renderForm({ initScripts: { uxp: "const f=async(x)=>{await x}", extendscript: "" } }, "uxp");
    format();
    await waitFor(() =>
      expect(docOf(/UXP init script/)).toBe("const f = async (x) => {\n  await x;\n};\n"),
    );
  });

  it("the formatted text is what OK sends", async () => {
    const { onOk } = renderForm(
      { initScripts: { uxp: "", extendscript: "var a=1" } },
      "extendscript",
    );
    format();
    await waitFor(() => expect(docOf(ES)).toBe("var a = 1;\n"));
    clickOk();
    expect(sentSettings(onOk).initScripts.extendscript).toBe("var a = 1;\n");
  });

  it("a parse error formats nothing, and the button's tooltip says why (negative)", async () => {
    renderForm({ initScripts: { uxp: "", extendscript: "var = ;" } }, "extendscript");
    expect(formatBtn().title).toMatch(/^Format the script with Prettier/);
    format();
    await waitFor(() =>
      expect(formatBtn().title).toBe("Nothing was formatted: line 1: Unexpected token"),
    );
    expect(docOf(ES)).toBe("var = ;");
    expect(formatBtn().getAttribute("aria-invalid")).toBe("true");
    setScript(ES, "var ok = 1;");
    expect(formatBtn().title).toMatch(/^Format the script with Prettier/);
    expect(formatBtn().getAttribute("aria-invalid")).toBeNull();
  });

  it("Format is one undo step", async () => {
    renderForm({ initScripts: { uxp: "", extendscript: "var a={b:1,c:[1,2,],}" } }, "extendscript");
    const original = docOf(ES);
    format();
    await waitFor(() => expect(docOf(ES)).not.toBe(original));
    act(() => void undo(editor(ES)));
    expect(docOf(ES)).toBe(original);
  });

  it("an empty script cannot be formatted (negative)", () => {
    renderForm({}, "extendscript");
    expect(formatBtn().disabled).toBe(true);
  });

  it("typing while Format runs wins: the stale result is dropped (negative)", async () => {
    renderForm({ initScripts: { uxp: "", extendscript: "var a=1" } }, "extendscript");
    format();
    setScript(ES, "var typed = 2");
    await new Promise((r) => setTimeout(r, 400));
    expect(docOf(ES)).toBe("var typed = 2");
  });
});

describe("PreferencesForm: Load and Save", () => {
  it("Load asks the host for the page's engine, with the script as edited", () => {
    const { onFile } = renderForm({}, "uxp");
    setScript(/UXP init script/, "const mine = 1;");
    fireEvent.click(screen.getByRole("button", { name: "Load…" }));
    expect(onFile).toHaveBeenCalledExactlyOnceWith("load", "uxp", "const mine = 1;");
  });

  it("the loaded text replaces the script; the buttons come back after the answer", async () => {
    const { onFile } = renderForm({}, "uxp");
    onFile.mockResolvedValue({ text: "const loaded = 1;" });
    fireEvent.click(screen.getByRole("button", { name: "Load…" }));
    await act(async () => {});
    expect(docOf(/UXP init script/)).toBe("const loaded = 1;");
    expect((screen.getByRole("button", { name: "Load…" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("a failed step shows its message in full and keeps the script; the next step clears it", async () => {
    const { onFile } = renderForm({ initScripts: { uxp: "kept", extendscript: "" } }, "uxp");
    onFile.mockResolvedValue({ notice: "init.idjs is larger than 1 MB: it was not loaded." });
    fireEvent.click(screen.getByRole("button", { name: "Load…" }));
    await act(async () => {});
    expect(document.querySelector('[data-part="notice"]')?.textContent).toBe(
      "init.idjs is larger than 1 MB: it was not loaded.",
    );
    expect(docOf(/UXP init script/)).toBe("kept");
    onFile.mockResolvedValue({});
    fireEvent.click(screen.getByRole("button", { name: "Save…" }));
    await act(async () => {});
    expect(document.querySelector('[data-part="notice"]')).toBeNull();
  });

  it("an onFile that rejects frees the buttons and says the step failed (negative)", async () => {
    const { onFile } = renderForm({}, "uxp");
    onFile.mockRejectedValue(new Error("bridge gone"));
    fireEvent.click(screen.getByRole("button", { name: "Load…" }));
    await act(async () => {});
    expect(document.querySelector('[data-part="notice"]')?.textContent).toBe(
      "The file step failed.",
    );
    expect((screen.getByRole("button", { name: "Load…" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("Save sends the page's engine; it is disabled for an empty script (negative)", () => {
    const { onFile } = renderForm({}, "extendscript");
    const save = screen.getByRole("button", { name: "Save…" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    setScript(/ExtendScript init script/, "var a;");
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(onFile).toHaveBeenCalledExactlyOnceWith("save", "extendscript", "var a;");
  });

  it("the buttons wait while the picker is up (negative)", () => {
    const { onFile } = renderForm({ initScripts: { uxp: "", extendscript: "x" } }, "extendscript");
    fireEvent.click(screen.getByRole("button", { name: "Load…" }));
    const load = screen.getByRole("button", { name: "Load…" }) as HTMLButtonElement;
    expect(load.disabled).toBe(true);
    fireEvent.click(load);
    expect(onFile).toHaveBeenCalledTimes(1);
  });

  it("no notice, no line", () => {
    renderForm({}, "uxp");
    expect(document.querySelector('[data-part="notice"]')).toBeNull();
  });
});

describe("PreferencesForm: console font and ligatures", () => {
  const fontSelect = () => screen.getByLabelText("Console font") as HTMLSelectElement;
  const ligatures = () => screen.getByLabelText("Ligatures") as HTMLInputElement;
  const pick = (id: string) => fireEvent.change(fontSelect(), { target: { value: id } });

  it("lists the three fonts in order, and shows Source Code Pro without ligatures by default", () => {
    renderForm();
    expect([...fontSelect().options].map((o) => o.textContent)).toEqual([
      "Source Code Pro",
      "JetBrains Mono",
      "Fira Code",
    ]);
    expect(fontSelect().value).toBe("source-code-pro");
    expect(ligatures().checked).toBe(false);
  });

  it("a choice and the switch go into the draft, and only OK sends them", () => {
    const { onOk } = renderForm();
    pick("jetbrains-mono");
    fireEvent.click(ligatures());
    expect(onOk).not.toHaveBeenCalled();
    clickOk();
    expect(sentSettings(onOk)).toMatchObject({ consoleFont: "jetbrains-mono", ligatures: true });
  });

  it("Cancel drops a font choice: no settings are sent (negative)", () => {
    const { onOk, onCancel } = renderForm();
    pick("fira-code");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOk).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("the switch is disabled for Source Code Pro, which has none, and keeps its value", () => {
    renderForm({ consoleFont: "jetbrains-mono", ligatures: true });
    expect(ligatures().disabled).toBe(false);
    pick("source-code-pro");
    expect(ligatures().disabled).toBe(true);
    expect(ligatures().checked).toBe(true);
    pick("fira-code");
    expect(ligatures().disabled).toBe(false);
  });

  it("an unknown stored font shows as the default (negative)", () => {
    renderForm({ consoleFont: "comic-mono" as never });
    expect(fontSelect().value).toBe("source-code-pro");
    expect(screen.queryByRole("button", { name: "Restore default Console font" })).toBeNull();
  });

  it("↺ restores Source Code Pro and ligatures off", () => {
    const { onOk } = renderForm({ consoleFont: "fira-code", ligatures: true });
    fireEvent.click(screen.getByRole("button", { name: "Restore default Console font" }));
    fireEvent.click(screen.getByRole("button", { name: "Restore default Ligatures" }));
    expect(
      screen.queryByRole("button", { name: /Restore default (Console font|Ligatures)/ }),
    ).toBeNull();
    clickOk();
    expect(sentSettings(onOk)).toMatchObject({ consoleFont: "source-code-pro", ligatures: false });
  });

  it("the Init editors show the draft's font and ligatures before OK", () => {
    renderForm({}, "extendscript");
    const box = () => document.querySelector<HTMLElement>("[data-init-editor]")!;
    expect(box().style.getPropertyValue("--font-mono")).toMatch(/^"source-code-pro"/);
    expect(box().style.fontVariantLigatures).toBe("none");
    page("General");
    pick("jetbrains-mono");
    fireEvent.click(ligatures());
    page("ExtendScript Init");
    expect(box().style.getPropertyValue("--font-mono")).toMatch(/^"jetbrains-mono"/);
    expect(box().style.fontVariantLigatures).toBe("normal");
  });
});

describe("PreferencesForm: the panel's contrast", () => {
  const select = () => screen.getByLabelText("Contrast") as HTMLSelectElement;

  it("is on the General page, normal by default, and OK sends the choice", () => {
    const { onOk } = renderForm({});
    expect(select().value).toBe("normal");
    expect(screen.queryByRole("button", { name: /^Restore default.*Contrast/ })).toBeNull();
    fireEvent.change(select(), { target: { value: "high" } });
    clickOk();
    expect(sentSettings(onOk).contrast).toBe("high");
  });

  it("the window shows the draft's contrast at once, and the default puts it back", () => {
    renderForm({ contrast: "high" });
    expect(document.body.dataset.contrast).toBe("high");
    fireEvent.change(select(), { target: { value: "normal" } });
    expect(document.body.dataset.contrast).toBeUndefined();
    fireEvent.change(select(), { target: { value: "high" } });
    fireEvent.click(screen.getByRole("button", { name: /^Restore default.*Contrast/ }));
    expect(select().value).toBe("normal");
    expect(document.body.dataset.contrast).toBeUndefined();
  });
});

describe("PreferencesForm: the Inspector page", () => {
  const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;
  const check = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

  it("shows the seven settings at their defaults for settings from before the page existed", () => {
    renderForm({}, "inspector");
    expect(field("Text size").value).toBe("12");
    expect(select("Density").value).toBe("compact");
    // Contrast is on the General page, for the whole panel.
    expect(screen.queryByLabelText("Contrast")).toBeNull();
    expect(select("Members").value).toBe("az");
    expect(select("Help in the list").value).toBe("line");
    expect(check("Full method signature").checked).toBe(true);
    expect(check("Enumeration codes").checked).toBe(true);
    expect(check("Advanced search").checked).toBe(true);
    expect(screen.queryAllByRole("button", { name: /^Restore default/ })).toHaveLength(0);
  });

  it("every edit is in what OK sends, as the whole Inspector block", () => {
    const { onOk } = renderForm({}, "inspector");
    enter(field("Text size"), "15");
    fireEvent.change(select("Density"), { target: { value: "comfortable" } });
    fireEvent.change(select("Members"), { target: { value: "declared" } });
    fireEvent.change(select("Help in the list"), { target: { value: "none" } });
    fireEvent.click(check("Full method signature"));
    fireEvent.click(check("Enumeration codes"));
    fireEvent.click(check("Advanced search"));
    clickOk();
    expect(sentSettings(onOk).inspector).toEqual({
      fontSize: 15,
      density: "comfortable",
      memberOrder: "declared",
      help: "none",
      fullSignature: false,
      enumCodes: false,
      advancedSearch: false,
    });
  });

  it("Cancel sends none of it (negative)", () => {
    const { onOk, onCancel } = renderForm({}, "inspector");
    fireEvent.click(check("Advanced search"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOk).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledWith("inspector");
  });

  it("a changed setting has its ↺, which restores the default", () => {
    const { onOk } = renderForm(
      { inspector: { ...DEFAULT_INSPECTOR_SETTINGS, memberOrder: "declared", fontSize: 18 } },
      "inspector",
    );
    expect(screen.getAllByRole("button", { name: /^Restore default/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Restore default Members" }));
    fireEvent.click(screen.getByRole("button", { name: "Restore default Text size" }));
    clickOk();
    expect(sentSettings(onOk).inspector).toEqual(DEFAULT_INSPECTOR_SETTINGS);
  });

  it("the text size is clamped to 8..24 and rounded; garbage is the default", () => {
    expect(clampInspectorFontSize("30")).toBe(24);
    expect(clampInspectorFontSize("3")).toBe(8);
    expect(clampInspectorFontSize("13.6")).toBe(14);
    expect(clampInspectorFontSize("x")).toBe(12);
    expect(clampInspectorFontSize("")).toBe(12);
  });
});

describe("Preferences › Inspector: the dictionary", () => {
  const ready = (over: Partial<DictionaryStatusMessage> = {}) =>
    ({
      state: "ready",
      url: null,
      appVersion: "20.5.5.119",
      domName: "20.4",
      domTime: "9-7-2026 19:29:54",
      classListHash: "a",
      classes: 1081,
      stale: false,
      ...over,
    }) as DictionaryStatusMessage;

  function renderInspector(dictionary: DictionaryStatusMessage | null, withRegenerate = true) {
    const onOk = vi.fn();
    const onRegenerate = vi.fn();
    render(
      <PreferencesForm
        initial={settings}
        category="inspector"
        onOk={onOk}
        onCancel={vi.fn()}
        onFile={vi.fn()}
        dictionary={dictionary}
        onRegenerate={withRegenerate ? onRegenerate : undefined}
      />,
    );
    const block = () => document.querySelector('[data-part="dictionary"]') as HTMLElement;
    return { onOk, onRegenerate, block };
  }

  it("says what the dictionary was generated from, the DOM's time day first", () => {
    const { block } = renderInspector(ready());
    expect(block().textContent).toContain(
      "Generated from InDesign 20.5.5.119 · DOM 20.4, 7 Sep 2026, 19:29",
    );
    expect(block().querySelector('[data-part="dictionary-stale"]')).toBeNull();
  });

  it("says when InDesign's DOM has changed since, in the warning colour", () => {
    const { block } = renderInspector(ready({ stale: true }));
    const stale = block().querySelector('[data-part="dictionary-stale"]');
    expect(stale?.textContent).toBe("InDesign's DOM has changed since");
    expect(stale).toHaveClass("text-warn-500");
  });

  it("Regenerate sends the draft as it is and the page, and waits: no second press", () => {
    const { onRegenerate, onOk } = renderInspector(ready({ stale: true }));
    fireEvent.click(screen.getByLabelText("Advanced search"));
    const button = screen.getByRole("button", { name: "Regenerate" });
    fireEvent.click(button);
    expect(onRegenerate).toHaveBeenCalledTimes(1);
    const [sent, category] = onRegenerate.mock.calls[0];
    expect(category).toBe("inspector");
    expect(sent.inspector.advancedSearch).toBe(!DEFAULT_INSPECTOR_SETTINGS.advancedSearch);
    expect(button).toBeDisabled();
    expect(onOk).not.toHaveBeenCalled();
  });

  it("a failure says so; before the first check there is no line, only the button (negative)", () => {
    const failed = renderInspector({ state: "failed", message: "modal dialog open" });
    expect(failed.block().textContent).toContain("The last generation failed: modal dialog open");
    failed.block().remove();
    const none = renderInspector(null);
    expect(none.block().textContent).toBe("Regenerate");
  });

  it("without a way to regenerate the button is disabled (negative)", () => {
    renderInspector(ready(), false);
    expect(screen.getByRole("button", { name: "Regenerate" })).toBeDisabled();
  });

  it("is on the Inspector page only (negative)", () => {
    renderForm({}, "general");
    expect(document.querySelector('[data-part="dictionary"]')).toBeNull();
  });

  it.for([
    ["9-7-2026 19:29:54", "7 Sep 2026, 19:29"],
    ["9-30-2026 10:2:0", "30 Sep 2026, 10:02"],
    ["10-13-2026 08:05:00", "13 Oct 2026, 08:05"],
    ["1-1-2027 0:00", "1 Jan 2027, 00:00"],
    ["13-9-2026 19:29:54", "13-9-2026 19:29:54"],
    ["9-32-2026 19:29:54", "9-32-2026 19:29:54"],
    ["7-9-2026 25:99:00", "7-9-2026 25:99:00"],
    ["2026-09-07T19:29:54", "2026-09-07T19:29:54"],
    ["", ""],
  ])("domTimeText(%j) is %j: anything it cannot read stays as it is", ([time, text]) => {
    expect(domTimeText(time)).toBe(text);
  });
});

// The page exists only in a build that reports usage. OK sends the choice only when this page
// changed it, so OK on another page never records consent.
describe("PreferencesForm: Usage data", () => {
  const view = {
    ask: null,
    offered: ["versions", "coinstalled", "features"] as const,
    choice: { share: true, fields: ["features"] },
    features: [],
    installId: "0123456789abcdef0123456789abcdef",
    forgetPending: false,
    lastSent: null,
    notice: null,
    beta: false,
  };
  function renderUsage(
    usage: { choice: null | { share: boolean; fields: string[] } } | null,
    more: Partial<typeof view> = {},
  ) {
    const onOk = vi.fn();
    // A picker that stays up until a test answers it.
    const onFile = vi.fn(
      (_k: "load" | "save", _e: ConsoleEngine, _t: string): Promise<FileDone> =>
        new Promise(() => {}),
    );
    render(
      <PreferencesForm
        initial={settings}
        category="general"
        onOk={onOk}
        onCancel={vi.fn()}
        onFile={onFile}
        usage={
          usage === null
            ? null
            : ({
                view: { ...view, ...more, offered: [...view.offered], choice: usage.choice },
                draft: usage.choice ?? { share: false, fields: [] },
              } as never)
        }
      />,
    );
    return { onOk, onFile };
  }

  it("a build without usage data has no Usage data page (negative)", () => {
    renderUsage(null);
    expect(screen.queryByRole("button", { name: "Usage data" })).toBeNull();
  });

  it("an edit on the page rides on OK", () => {
    const { onOk } = renderUsage({ choice: view.choice });
    page("Usage data");
    fireEvent.click(screen.getByRole("checkbox", { name: /Versions/ }));
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onOk).toHaveBeenCalledExactlyOnceWith(settings, "usage", {
      share: true,
      fields: ["versions", "features"],
    });
  });

  it("Enter on the last report's fold opens it: it does not OK (negative)", () => {
    const { onOk } = renderUsage(
      { choice: view.choice },
      { lastSent: { date: "2026-11-26", body: "{}" } as never },
    );
    page("Usage data");
    const fold = document.querySelector("summary")!;
    fold.focus();
    keydown(fold, "Enter");
    expect(onOk).not.toHaveBeenCalled();
  });

  it("OK without an edit sends no choice, even before the first one (negative)", () => {
    const { onOk } = renderUsage({ choice: null });
    page("Usage data");
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onOk).toHaveBeenCalledExactlyOnceWith(settings, "usage");
  });

  it("before any choice, switching on and off again answers nothing (negative)", () => {
    const { onOk } = renderUsage({ choice: null });
    page("Usage data");
    const share = screen.getByRole("checkbox", { name: /Share usage data/ });
    fireEvent.click(share);
    fireEvent.click(share);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onOk).toHaveBeenCalledExactlyOnceWith(settings, "usage");
  });

  it("an edit undone sends no choice (negative)", () => {
    const { onOk } = renderUsage({ choice: view.choice });
    page("Usage data");
    const versions = screen.getByRole("checkbox", { name: /Versions/ });
    fireEvent.click(versions);
    fireEvent.click(versions);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onOk).toHaveBeenCalledExactlyOnceWith(settings, "usage");
  });

  it("the page's draft survives a Load: OK still sends it", async () => {
    const { onFile, onOk } = renderUsage({ choice: view.choice });
    onFile.mockResolvedValue({ text: "loaded" });
    page("Usage data");
    fireEvent.click(screen.getByRole("checkbox", { name: /Share usage data/ }));
    page("UXP Init");
    fireEvent.click(screen.getByRole("button", { name: "Load…" }));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onOk).toHaveBeenCalledExactlyOnceWith(
      { ...settings, initScripts: { ...settings.initScripts, uxp: "loaded" } },
      "uxp",
      { share: false, fields: [] },
    );
  });
});

describe("PreferencesForm: AI agents", () => {
  it("Allow agents is off by default, and OK reports it turned on", () => {
    const { onOk } = renderForm({}, "agents");
    const box = screen.getByLabelText(/Allow agents to run code in InDesign/) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onOk.mock.calls[0]![0]).toMatchObject({ allowAgents: true });
    expect(onOk.mock.calls[0]![1]).toBe("agents");
  });

  it("shows a stored true, and the restore puts it back off", () => {
    const { onOk } = renderForm({ allowAgents: true }, "agents");
    const box = screen.getByLabelText(/Allow agents to run code in InDesign/) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Restore default Allow agents" }));
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onOk.mock.calls[0]![0]).toMatchObject({ allowAgents: false });
  });
});

describe("PreferencesForm: dock the panel at launch", () => {
  const box = () =>
    screen.getByRole("checkbox", { name: /Dock the panel at launch/ }) as HTMLInputElement;

  it("is on when the setting is absent, and OK reports it turned off", () => {
    const { onOk } = renderForm({}, "general");
    expect(box().checked).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Restore default Dock the panel at launch" }),
    ).toBeNull();
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onOk.mock.calls[0]![0]).toMatchObject({ restoreDock: false });
  });

  it("shows a stored false, and the restore puts it back on", () => {
    const { onOk } = renderForm({ restoreDock: false }, "general");
    expect(box().checked).toBe(false);
    fireEvent.click(
      screen.getByRole("button", { name: "Restore default Dock the panel at launch" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onOk.mock.calls[0]![0]).toMatchObject({ restoreDock: true });
  });
});
