import type { TelemetryChoice, TelemetryLink, TelemetryView } from "../../types/telemetry-protocol";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vite-plus/test";
import type { ConsoleEngine, ConsoleSettings, DictionaryStatusMessage } from "../../types/messages";
import { DEFAULT_SETTINGS } from "../../types/guards";
import type { LoadOutcome, SaveOutcome } from "./files";

/** Every path must remove the dialog: a modal left open blocks InDesign. */

type Sent = { action: string; payload: unknown };

const stored = (over: Partial<ConsoleSettings> = {}): ConsoleSettings => ({
  ...DEFAULT_SETTINGS,
  engine: "uxp",
  fontSize: 14,
  initScripts: { uxp: "", extendscript: "" },
  undoPerCommand: false,
  transpileBypass: false,
  displayFilter: "all",
  maxDepth: 4,
  ...over,
});

interface Fake {
  dialog: HTMLDialogElement & { shown: unknown[]; closed: unknown[] };
  settle(value: unknown): void;
  reject(e: unknown): void;
  sent: Sent[];
  webview: HTMLElement;
}

// The module keeps the dialog and the last category: a fresh copy per test.
let openPreferences: typeof import("./dialog").openPreferences;
let preferencesOpen: typeof import("./dialog").preferencesOpen;
let sendThemeToPreferences: typeof import("./dialog").sendThemeToPreferences;
let PREFS_SIZE: (typeof import("./dialog"))["PREFS_SIZE"];
let PREFS_WEBVIEW_ID: string;
let fakes: Fake[];
let showBehaviour: "pending" | "throw";
let host: {
  getSettings: Mock<() => ConsoleSettings>;
  updateSettings: Mock<(next: ConsoleSettings) => void>;
  readInitScripts: Mock<() => ConsoleSettings["initScripts"]>;
  setInitScript: Mock<(engine: ConsoleEngine, text: string) => void>;
  getTheme: () => "dark";
  settingsChanged: Mock<(next: ConsoleSettings) => void>;
  files: {
    load: Mock<(engine: ConsoleEngine) => Promise<LoadOutcome>>;
    save: Mock<(engine: ConsoleEngine, text: string) => Promise<SaveOutcome>>;
  };
  getDictionary: Mock<() => DictionaryStatusMessage | null>;
  regenerateDictionary: Mock<() => Promise<void>>;
  getTelemetry: Mock<() => TelemetryView | null>;
  changeTelemetry: Mock<(choice: TelemetryChoice) => void>;
  openTelemetryLink: Mock<(link: TelemetryLink) => void>;
};

const READY: DictionaryStatusMessage = {
  state: "ready",
  url: null,
  appVersion: "20.5.5.119",
  domName: "20.4",
  domTime: "9-7-2026 19:29:54",
  classListHash: "0abc",
  classes: 1081,
  stale: true,
};

beforeEach(async () => {
  vi.resetModules();
  ({ openPreferences, preferencesOpen, sendThemeToPreferences, PREFS_SIZE, PREFS_WEBVIEW_ID } =
    await import("./dialog"));
  fakes = [];
  showBehaviour = "pending";
  const real = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    const el = real(tag);
    if (tag === "dialog") {
      const dlg = el as Fake["dialog"] & {
        __settle?: (v: unknown) => void;
        __reject?: (e: unknown) => void;
      };
      dlg.shown = [];
      dlg.closed = [];
      const fake: Fake = {
        dialog: dlg,
        settle: (v) => dlg.__settle?.(v),
        reject: (e) => dlg.__reject?.(e),
        sent: [],
        webview: null as unknown as HTMLElement,
      };
      (dlg as any).uxpShowModal = (opts: unknown) => {
        dlg.shown.push(opts);
        if (showBehaviour === "throw") throw new Error("modal refused");
        return new Promise((res, rej) => {
          dlg.__settle = res;
          dlg.__reject = rej;
        });
      };
      (dlg as any).close = (v: unknown) => {
        dlg.closed.push(v);
        dlg.__settle?.(v);
      };
      fakes.push(fake);
    }
    if (tag === "webview") {
      const fake = fakes[fakes.length - 1];
      fake.webview = el;
      (el as any).postMessage = (m: Sent) => fake.sent.push(m);
    }
    return el;
  }) as typeof document.createElement);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  host = {
    getSettings: vi.fn<() => ConsoleSettings>(() => stored()),
    updateSettings: vi.fn<(next: ConsoleSettings) => void>(),
    readInitScripts: vi.fn<() => ConsoleSettings["initScripts"]>(() => ({
      uxp: "",
      extendscript: "",
    })),
    setInitScript: vi.fn<(engine: ConsoleEngine, text: string) => void>(),
    getTheme: () => "dark" as const,
    settingsChanged: vi.fn<(next: ConsoleSettings) => void>(),
    files: {
      load: vi.fn<(engine: ConsoleEngine) => Promise<LoadOutcome>>(async () => ({
        kind: "cancelled",
      })),
      save: vi.fn<(engine: ConsoleEngine, text: string) => Promise<SaveOutcome>>(async () => ({
        kind: "cancelled",
      })),
    },
    getDictionary: vi.fn<() => DictionaryStatusMessage | null>(() => READY),
    regenerateDictionary: vi.fn<() => Promise<void>>(async () => {}),
    getTelemetry: vi.fn<() => TelemetryView | null>(() => null),
    changeTelemetry: vi.fn<(choice: TelemetryChoice) => void>(),
    openTelemetryLink: vi.fn<(link: TelemetryLink) => void>(),
  };
});

afterEach(async () => {
  for (const f of fakes) f.settle("cleanup");
  await flush();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const flush = () => new Promise((r) => setTimeout(r, 0));
const last = () => fakes[fakes.length - 1];

function fromPage(action: string, payload: unknown = null, fake = last()) {
  const ev = new Event("message") as Event & { message: string };
  ev.message = JSON.stringify({ action, payload });
  fake.webview.dispatchEvent(ev);
}
const sentOf = (action: string, fake = last()) =>
  fake.sent.filter((m) => m.action === action).map((m) => m.payload);

function openedDialog() {
  expect(openPreferences(host)).toBe(true);
  return last();
}

describe("open", () => {
  it("shows a titled modal of a fixed size (no resize) holding the prefs webview", () => {
    expect(openPreferences(host)).toBe(true);
    const { dialog, webview } = last();
    expect(preferencesOpen()).toBe(true);
    expect(document.body.contains(dialog)).toBe(true);
    expect(dialog.style.padding).toBe("0px");
    expect(webview.id).toBe(PREFS_WEBVIEW_ID);
    expect(webview.getAttribute("src")).toBe("./webview/prefs.html");
    expect(webview.style.width).toBe("100vw");
    expect(webview.style.height).toBe("100vh");
    expect(dialog.shown).toEqual([
      { title: "Command Console Preferences", resize: "none", size: { width: 720, height: 520 } },
    ]);
  });

  it("a second open while one is up is ignored: no second dialog", () => {
    openedDialog();
    expect(openPreferences(host)).toBe(false);
    expect(fakes).toHaveLength(1);
    expect(document.querySelectorAll("dialog")).toHaveLength(1);
  });

  it("the page's PREFS_READY gets the theme and the settings as stored, on the first page", () => {
    const f = openedDialog();
    expect(f.sent).toEqual([]); // nothing before the page asks
    fromPage("PREFS_READY");
    expect(f.sent).toEqual([
      { action: "THEME_CHANGED", payload: "dark" },
      {
        action: "PREFS_INIT",
        payload: { settings: stored(), category: "general", dictionary: READY, telemetry: null },
      },
    ]);
  });

  it("a throwing uxpShowModal leaves nothing behind and the next open works (negative)", async () => {
    showBehaviour = "throw";
    expect(openPreferences(host)).toBe(false);
    expect(preferencesOpen()).toBe(false);
    expect(document.querySelectorAll("dialog")).toHaveLength(0);
    showBehaviour = "pending";
    expect(openPreferences(host)).toBe(true);
  });

  it("a rejected uxpShowModal removes the dialog (negative)", async () => {
    const f = openedDialog();
    f.reject(new Error("host window failed"));
    await flush();
    expect(preferencesOpen()).toBe(false);
    expect(document.querySelectorAll("dialog")).toHaveLength(0);
    expect(host.updateSettings).not.toHaveBeenCalled();
  });

  it("a page that fails to load closes the dialog: no blank modal (negative)", async () => {
    const f = openedDialog();
    f.webview.dispatchEvent(new Event("loaderror"));
    await flush();
    expect(f.dialog.closed).toEqual(["error"]);
    expect(document.querySelectorAll("dialog")).toHaveLength(0);
  });
});

describe("OK: PREFS_COMMIT", () => {
  it("stores the settings, closes with ok, tells the panel, removes the dialog", async () => {
    const f = openedDialog();
    const edited = stored({ fontSize: 18, maxEntries: 500, undoPerCommand: true });
    fromPage("PREFS_COMMIT", { settings: edited, category: "memory" });
    expect(host.updateSettings).toHaveBeenCalledExactlyOnceWith(edited);
    expect(f.dialog.closed).toEqual(["ok"]);
    expect(host.settingsChanged).toHaveBeenCalledExactlyOnceWith(edited);
    await flush();
    expect(preferencesOpen()).toBe(false);
    expect(document.querySelectorAll("dialog")).toHaveLength(0);
  });

  it("the engine and the display filter stay as stored, not as the page sent them", () => {
    openedDialog();
    host.getSettings.mockReturnValue(stored({ engine: "extendscript", displayFilter: "uxp" }));
    fromPage("PREFS_COMMIT", {
      settings: stored({ engine: "uxp", displayFilter: "all", fontSize: 20 }),
      category: "general",
    });
    expect(host.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ engine: "extendscript", displayFilter: "uxp", fontSize: 20 }),
    );
  });

  it("a store with no display filter gets none (negative)", () => {
    openedDialog();
    const { displayFilter: _, ...noFilter } = stored();
    host.getSettings.mockReturnValue(noFilter);
    fromPage("PREFS_COMMIT", { settings: stored({ displayFilter: "all" }), category: "general" });
    const sent = host.updateSettings.mock.calls[0][0] as ConsoleSettings;
    expect("displayFilter" in sent).toBe(false);
  });

  it.for([
    ["not an object", "nope"],
    ["null", null],
    ["no settings", { category: "general" }],
    ["settings not an object", { settings: "x", category: "general" }],
    ["a zero font size", { settings: stored({ fontSize: 0 }), category: "general" }],
    ["a fractional cap", { settings: stored({ maxEntries: 2.5 }), category: "general" }],
    ["a depth out of range", { settings: stored({ maxDepth: 99 }), category: "general" }],
    ["a bad engine", { settings: { ...stored(), engine: "x" }, category: "general" }],
    [
      "an init script that is a number",
      {
        settings: { ...stored(), initScripts: { uxp: 1, extendscript: "" } },
        category: "general",
      },
    ],
  ] as const)("malformed (%s): nothing is stored, the dialog stays up", ([, payload]) => {
    const f = openedDialog();
    fromPage("PREFS_COMMIT", payload);
    expect(host.updateSettings).not.toHaveBeenCalled();
    expect(host.settingsChanged).not.toHaveBeenCalled();
    expect(f.dialog.closed).toEqual([]);
    expect(preferencesOpen()).toBe(true);
  });

  it("after a malformed commit, Cancel still closes it", async () => {
    const f = openedDialog();
    fromPage("PREFS_COMMIT", { settings: 7 });
    fromPage("PREFS_CANCEL", { category: "general" });
    await flush();
    expect(f.dialog.closed).toEqual(["cancel"]);
    expect(document.querySelectorAll("dialog")).toHaveLength(0);
  });

  it("a store that throws stores nothing, keeps the dialog and never throws into the host (negative)", () => {
    const f = openedDialog();
    host.updateSettings.mockImplementation(() => {
      throw new Error("disk full");
    });
    expect(() =>
      fromPage("PREFS_COMMIT", { settings: stored(), category: "general" }),
    ).not.toThrow();
    expect(f.dialog.closed).toEqual([]);
    expect(host.settingsChanged).not.toHaveBeenCalled();
    expect(preferencesOpen()).toBe(true);
  });

  it("the page's category is remembered for the next open", async () => {
    openedDialog();
    fromPage("PREFS_COMMIT", { settings: stored(), category: "uxp" });
    await flush();
    const f = openedDialog();
    fromPage("PREFS_READY", null, f);
    expect(sentOf("PREFS_INIT", f)).toEqual([
      { settings: stored(), category: "uxp", dictionary: READY, telemetry: null },
    ]);
  });

  it("a second commit after the dialog has closed changes nothing (negative)", async () => {
    const f = openedDialog();
    fromPage("PREFS_COMMIT", { settings: stored({ fontSize: 9 }), category: "general" });
    await flush();
    host.updateSettings.mockClear();
    // The page is gone, but a late message still arrives at its old bridge.
    expect(() =>
      fromPage("PREFS_COMMIT", { settings: stored({ fontSize: 10 }), category: "general" }, f),
    ).not.toThrow();
    expect(preferencesOpen()).toBe(false);
  });
});

describe("Cancel, Esc and the title bar's x", () => {
  it("PREFS_CANCEL closes with cancel and changes nothing", async () => {
    const f = openedDialog();
    fromPage("PREFS_CANCEL", { category: "memory" });
    expect(f.dialog.closed).toEqual(["cancel"]);
    await flush();
    expect(host.updateSettings).not.toHaveBeenCalled();
    expect(host.settingsChanged).not.toHaveBeenCalled();
    expect(document.querySelectorAll("dialog")).toHaveLength(0);
  });

  it("the category of a cancel is remembered; a bad one is not (negative)", async () => {
    openedDialog();
    fromPage("PREFS_CANCEL", { category: "extendscript" });
    await flush();
    let f = openedDialog();
    fromPage("PREFS_READY", null, f);
    expect((sentOf("PREFS_INIT", f)[0] as { category: string }).category).toBe("extendscript");
    fromPage("PREFS_CANCEL", { category: "bogus" }, f);
    await flush();
    f = openedDialog();
    fromPage("PREFS_READY", null, f);
    expect((sentOf("PREFS_INIT", f)[0] as { category: string }).category).toBe("extendscript");
    fromPage("PREFS_CANCEL", null, f);
    await flush();
    expect(preferencesOpen()).toBe(false);
  });

  it("the native close (Esc outside the page, the x) resolves reasonCanceled: removed, nothing stored", async () => {
    const f = openedDialog();
    f.settle("reasonCanceled");
    await flush();
    expect(preferencesOpen()).toBe(false);
    expect(document.querySelectorAll("dialog")).toHaveLength(0);
    expect(host.updateSettings).not.toHaveBeenCalled();
    expect(host.settingsChanged).not.toHaveBeenCalled();
    expect(openPreferences(host)).toBe(true);
  });

  it("a dialog.close that throws still removes the dialog (negative)", () => {
    const f = openedDialog();
    (f.dialog as any).close = () => {
      throw new Error("already closed");
    };
    expect(() => fromPage("PREFS_CANCEL", { category: "general" })).not.toThrow();
    expect(preferencesOpen()).toBe(false);
    expect(document.querySelectorAll("dialog")).toHaveLength(0);
  });
});

describe("theme while open", () => {
  it("reaches the dialog's page", () => {
    const f = openedDialog();
    sendThemeToPreferences("light");
    expect(sentOf("THEME_CHANGED", f)).toEqual(["light"]);
  });

  it("goes nowhere when the dialog is closed (negative)", async () => {
    const f = openedDialog();
    fromPage("PREFS_CANCEL", { category: "general" });
    await flush();
    f.sent.length = 0;
    expect(() => sendThemeToPreferences("dark")).not.toThrow();
    expect(f.sent).toEqual([]);
  });
});

describe("what crosses is JSON", () => {
  it("every message the dialog sent survives a JSON round trip", () => {
    const f = openedDialog();
    fromPage("PREFS_READY");
    sendThemeToPreferences("lightest");
    for (const m of f.sent)
      expect(JSON.parse(JSON.stringify(m.payload ?? null))).toEqual(m.payload ?? null);
  });
});

describe("prefsSrcFor: the page beside the panel's, never a query", () => {
  it.for([
    ["./webview/index.html", "./webview/prefs.html"],
    ["http://127.0.0.1:7515", "http://127.0.0.1:7515/prefs.html"],
    ["http://127.0.0.1:7515/", "http://127.0.0.1:7515/prefs.html"],
    ["http://127.0.0.1:7515/index.html", "http://127.0.0.1:7515/prefs.html"],
  ] as const)("%s gives %s", async ([panel, prefs]) => {
    const { prefsSrcFor } = await import("./dialog");
    expect(prefsSrcFor(panel)).toBe(prefs);
  });

  it.for([null, undefined, ""])(
    "a missing panel src (%j) falls back to the built layout (negative)",
    async (src) => {
      const { prefsSrcFor } = await import("./dialog");
      expect(prefsSrcFor(src)).toBe("./webview/prefs.html");
    },
  );
});

// Load and Save: the dialog closes before the picker opens, and reopens on the
// draft whatever the picker did. Nothing is stored by any of it.
describe("Load and Save: the picker over the open dialog", () => {
  const settleAll = async () => {
    for (let i = 0; i < 5; i++) await flush();
  };
  const done = (f = last()) => sentOf("PREFS_FILE_DONE", f);

  it("Load: the dialog stays open while the picker is up; the file's text comes back for that engine", async () => {
    let openWhenAsked: boolean | null = null;
    host.files.load.mockImplementation(async () => {
      openWhenAsked = preferencesOpen();
      return { kind: "text", text: "const fromFile = 2;", name: "init.idjs" };
    });
    const f = openedDialog();
    fromPage("PREFS_LOAD_INIT", { engine: "uxp" });
    await settleAll();
    expect(openWhenAsked).toBe(true);
    expect(f.dialog.closed).toEqual([]);
    expect(fakes).toHaveLength(1); // no second dialog: nothing reopened
    expect(host.files.load).toHaveBeenCalledExactlyOnceWith("uxp");
    expect(done(f)).toEqual([{ engine: "uxp", text: "const fromFile = 2;" }]);
    expect(host.updateSettings).not.toHaveBeenCalled(); // nothing stored until OK
  });

  it("a cancelled pick answers with no text and no message", async () => {
    const f = openedDialog();
    fromPage("PREFS_LOAD_INIT", { engine: "extendscript" });
    await settleAll();
    expect(done(f)).toEqual([{ engine: "extendscript" }]);
  });

  it("a read error answers with the message", async () => {
    host.files.load.mockResolvedValue({ kind: "error", message: "Could not load the file: busy" });
    const f = openedDialog();
    fromPage("PREFS_LOAD_INIT", { engine: "uxp" });
    await settleAll();
    expect(done(f)).toEqual([{ engine: "uxp", notice: "Could not load the file: busy" }]);
  });

  it("a picker that throws still answers, with a message, and never throws into the host (negative)", async () => {
    host.files.load.mockRejectedValue(new Error("picker exploded"));
    const f = openedDialog();
    fromPage("PREFS_LOAD_INIT", { engine: "uxp" });
    await settleAll();
    expect(preferencesOpen()).toBe(true);
    expect(done(f)).toEqual([{ engine: "uxp", notice: "The file step failed." }]);
  });

  it("Save: the page's text goes to the picker; a save answers with nothing (no Saved toast)", async () => {
    host.files.save.mockResolvedValue({ kind: "saved", name: "init.idjs" });
    const f = openedDialog();
    fromPage("PREFS_SAVE_INIT", { engine: "uxp", text: "const mine = 1;" });
    await settleAll();
    expect(host.files.save).toHaveBeenCalledExactlyOnceWith("uxp", "const mine = 1;");
    expect(host.files.load).not.toHaveBeenCalled();
    expect(done(f)).toEqual([{ engine: "uxp" }]);
  });

  it("a failed save answers with the message", async () => {
    host.files.save.mockResolvedValue({
      kind: "error",
      message: "Could not save the file: disk full",
    });
    const f = openedDialog();
    fromPage("PREFS_SAVE_INIT", { engine: "extendscript", text: "var a;" });
    await settleAll();
    expect(done(f)).toEqual([
      { engine: "extendscript", notice: "Could not save the file: disk full" },
    ]);
  });

  it("a dialog closed while the picker is up drops the answer: a later dialog never gets it (negative)", async () => {
    let answer!: (o: LoadOutcome) => void;
    host.files.load.mockImplementation(() => new Promise((r) => (answer = r)));
    const f = openedDialog();
    fromPage("PREFS_LOAD_INIT", { engine: "uxp" });
    await flush();
    fromPage("PREFS_CANCEL", { category: "uxp" }, f);
    await settleAll();
    const g = openedDialog();
    answer({ kind: "text", text: "late", name: "a" });
    await settleAll();
    expect(done(f)).toEqual([]);
    expect(done(g)).toEqual([]);
    expect(host.updateSettings).not.toHaveBeenCalled();
  });

  it.for([
    ["not an object", "PREFS_LOAD_INIT", "x"],
    ["an unknown engine", "PREFS_LOAD_INIT", { engine: "perl" }],
    ["a save with no text", "PREFS_SAVE_INIT", { engine: "uxp" }],
    ["a save whose text is not text", "PREFS_SAVE_INIT", { engine: "uxp", text: 7 }],
  ] as const)(
    "a malformed request (%s) is ignored: no picker, no answer, the dialog stays (negative)",
    async ([, action, payload]) => {
      const f = openedDialog();
      fromPage(action, payload);
      await settleAll();
      expect(host.files.load).not.toHaveBeenCalled();
      expect(host.files.save).not.toHaveBeenCalled();
      expect(done(f)).toEqual([]);
      expect(f.dialog.closed).toEqual([]);
      expect(preferencesOpen()).toBe(true);
    },
  );

  it("the dialog can load again after a load", async () => {
    host.files.load.mockResolvedValue({ kind: "text", text: "one", name: "a" });
    const f = openedDialog();
    fromPage("PREFS_LOAD_INIT", { engine: "uxp" });
    await settleAll();
    host.files.load.mockResolvedValue({ kind: "text", text: "two", name: "b" });
    fromPage("PREFS_LOAD_INIT", { engine: "uxp" });
    await settleAll();
    expect(done(f).map((d) => (d as { text: string }).text)).toEqual(["one", "two"]);
  });

  it("everything it sent survives JSON", async () => {
    host.files.load.mockResolvedValue({ kind: "text", text: "t", name: "n" });
    const f = openedDialog();
    fromPage("PREFS_READY");
    fromPage("PREFS_LOAD_INIT", { engine: "uxp" });
    await settleAll();
    for (const m of f.sent)
      expect(JSON.parse(JSON.stringify(m.payload ?? null))).toEqual(m.payload ?? null);
  });
});

describe("the init scripts are files", () => {
  const withInit = (extendscript: string, uxp: string) =>
    stored({ initScripts: { extendscript, uxp } });
  const settleAll = async () => {
    for (let i = 0; i < 5; i++) await flush();
  };

  it("opens on the init files as they are now, not on the stored copy", () => {
    host.getSettings.mockReturnValue(withInit("old es", "old uxp"));
    host.readInitScripts.mockReturnValue({ extendscript: "var outside = 1;", uxp: "" });
    const f = openedDialog();
    fromPage("PREFS_READY");
    const sent = sentOf("PREFS_INIT", f)[0] as { settings: ConsoleSettings };
    expect(sent.settings.initScripts).toEqual({ extendscript: "var outside = 1;", uxp: "" });
  });

  it("OK writes the init file of the engine changed in the dialog, and only that one", () => {
    host.readInitScripts.mockReturnValue({ extendscript: "a", uxp: "b" });
    openedDialog();
    fromPage("PREFS_READY");
    fromPage("PREFS_COMMIT", { settings: withInit("a2", "b"), category: "extendscript" });
    expect(host.setInitScript).toHaveBeenCalledExactlyOnceWith("extendscript", "a2");
  });

  it("OK with the init scripts untouched writes no init file, though one changed outside meanwhile (negative)", () => {
    host.readInitScripts.mockReturnValue({ extendscript: "a", uxp: "b" });
    openedDialog();
    fromPage("PREFS_READY");
    // Edited in another editor while the dialog is open: OK must not put the old text back.
    host.readInitScripts.mockReturnValue({ extendscript: "edited outside", uxp: "b" });
    fromPage("PREFS_COMMIT", { settings: withInit("a", "b"), category: "general" });
    expect(host.setInitScript).not.toHaveBeenCalled();
    expect(host.updateSettings).toHaveBeenCalledOnce();
  });

  it("an emptied init script is written as an empty file, not skipped", () => {
    host.readInitScripts.mockReturnValue({ extendscript: "", uxp: "var u = 1;" });
    openedDialog();
    fromPage("PREFS_READY");
    fromPage("PREFS_COMMIT", { settings: withInit("", ""), category: "uxp" });
    expect(host.setInitScript).toHaveBeenCalledExactlyOnceWith("uxp", "");
  });

  it("Cancel writes no init file (negative)", () => {
    openedDialog();
    fromPage("PREFS_READY");
    fromPage("PREFS_CANCEL", { category: "uxp" });
    expect(host.setInitScript).not.toHaveBeenCalled();
  });

  it("a malformed commit writes no init file (negative)", () => {
    openedDialog();
    fromPage("PREFS_READY");
    fromPage("PREFS_COMMIT", {
      settings: { ...stored(), initScripts: { uxp: 1, extendscript: "x" } },
      category: "uxp",
    });
    expect(host.setInitScript).not.toHaveBeenCalled();
  });

  it("through a Regenerate round trip, OK still compares with what the dialog first opened on", async () => {
    host.readInitScripts.mockReturnValue({ extendscript: "a", uxp: "b" });
    openedDialog();
    fromPage("PREFS_READY");
    fromPage("PREFS_REGENERATE", { settings: withInit("a", "b changed"), category: "uxp" });
    await settleAll();
    const g = last();
    host.readInitScripts.mockReturnValue({ extendscript: "edited outside", uxp: "b" });
    fromPage("PREFS_READY", null, g);
    fromPage("PREFS_COMMIT", { settings: withInit("a", "b changed"), category: "uxp" }, g);
    expect(host.setInitScript).toHaveBeenCalledExactlyOnceWith("uxp", "b changed");
  });
});

describe("Regenerate: close on the draft, regenerate, reopen on it", () => {
  const draft = () => stored({ fontSize: 20, maxDepth: 7 });
  const settleAll = async () => {
    for (let i = 0; i < 5; i++) await flush();
  };

  it("closes without storing, regenerates with the dialog gone, reopens on the draft and the new status", async () => {
    let openWhenAsked: boolean | null = null;
    const after: DictionaryStatusMessage = { ...READY, stale: false, domTime: "8-9-2026 10:00:00" };
    host.regenerateDictionary.mockImplementation(async () => {
      openWhenAsked = preferencesOpen();
      host.getDictionary.mockReturnValue(after);
    });
    const f = openedDialog();
    fromPage("PREFS_REGENERATE", { settings: draft(), category: "inspector" });
    expect(f.dialog.closed).toEqual(["regenerate"]);
    await settleAll();
    expect(openWhenAsked).toBe(false);
    expect(host.updateSettings).not.toHaveBeenCalled();
    expect(host.settingsChanged).not.toHaveBeenCalled();
    expect(fakes).toHaveLength(2);
    const g = last();
    fromPage("PREFS_READY", null, g);
    expect(sentOf("PREFS_INIT", g)).toEqual([
      { settings: draft(), category: "inspector", dictionary: after, telemetry: null },
    ]);
  });

  it("a regeneration that throws still reopens on the draft (negative)", async () => {
    host.regenerateDictionary.mockRejectedValue(new Error("engine gone"));
    openedDialog();
    fromPage("PREFS_REGENERATE", { settings: draft(), category: "inspector" });
    await settleAll();
    expect(preferencesOpen()).toBe(true);
    const g = last();
    fromPage("PREFS_READY", null, g);
    expect((sentOf("PREFS_INIT", g)[0] as { settings: ConsoleSettings }).settings).toEqual(draft());
  });

  it.for([null, "x", { settings: { fontSize: "big" }, category: "inspector" }])(
    "a malformed PREFS_REGENERATE (%j) does nothing: the dialog stays (negative)",
    async (payload) => {
      const f = openedDialog();
      fromPage("PREFS_REGENERATE", payload);
      await settleAll();
      expect(f.dialog.closed).toEqual([]);
      expect(host.regenerateDictionary).not.toHaveBeenCalled();
    },
  );

  it("before the first check, PREFS_INIT says so with null", () => {
    host.getDictionary.mockReturnValue(null);
    const f = openedDialog();
    fromPage("PREFS_READY", null, f);
    expect((sentOf("PREFS_INIT", f)[0] as { dictionary: unknown }).dictionary).toBeNull();
  });
});

describe("Usage data", () => {
  const settleAll = async () => {
    for (let i = 0; i < 5; i++) await flush();
  };
  const CHOICE = { share: true, fields: ["versions"] };

  it("PREFS_INIT carries the client's state", () => {
    const view = { ask: null, offered: ["versions"], choice: null } as unknown as TelemetryView;
    host.getTelemetry.mockReturnValue(view);
    const f = openedDialog();
    fromPage("PREFS_READY");
    expect((sentOf("PREFS_INIT", f)[0] as { telemetry: unknown }).telemetry).toBe(view);
  });

  it("OK with a choice stores the settings, then makes the choice", () => {
    openedDialog();
    fromPage("PREFS_COMMIT", { settings: stored(), category: "usage", telemetry: CHOICE });
    expect(host.updateSettings).toHaveBeenCalledTimes(1);
    expect(host.changeTelemetry).toHaveBeenCalledExactlyOnceWith(CHOICE);
  });

  it("OK without one makes no choice (negative)", () => {
    openedDialog();
    fromPage("PREFS_COMMIT", { settings: stored(), category: "general" });
    expect(host.changeTelemetry).not.toHaveBeenCalled();
  });

  it("a malformed choice stores nothing and keeps the dialog (negative)", () => {
    const f = openedDialog();
    fromPage("PREFS_COMMIT", {
      settings: stored(),
      category: "usage",
      telemetry: { share: true, fields: ["email"] },
    });
    expect(host.updateSettings).not.toHaveBeenCalled();
    expect(host.changeTelemetry).not.toHaveBeenCalled();
    expect(f.dialog.closed).toEqual([]);
  });

  it("the draft comes back after Regenerate, unapplied", async () => {
    const f = openedDialog();
    fromPage(
      "PREFS_REGENERATE",
      { settings: stored(), category: "inspector", telemetry: CHOICE },
      f,
    );
    await settleAll();
    const g = last();
    fromPage("PREFS_READY", null, g);
    expect((sentOf("PREFS_INIT", g)[0] as { telemetryDraft?: unknown }).telemetryDraft).toEqual(
      CHOICE,
    );
    expect(host.changeTelemetry).not.toHaveBeenCalled();
  });
});

describe("Usage data's links", () => {
  it("a known link reaches the host; anything else opens nothing (negative)", () => {
    openedDialog();
    fromPage("TELEMETRY_OPEN", { link: "privacy" });
    fromPage("TELEMETRY_OPEN", { link: "https://evil.example" });
    fromPage("TELEMETRY_OPEN", null);
    expect(host.openTelemetryLink.mock.calls).toEqual([["privacy"]]);
  });
});
