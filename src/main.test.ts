import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ExecuteResult, ProbePayload, ProbeReceived } from "../types/messages";
import {
  PROBE_MAX_SIZE,
  probeEntriesProblem,
  probeString,
  probeStringProblem,
} from "../types/probe";

const h = vi.hoisted(() => {
  const app = {
    documents: { length: 0 },
    selectionImpl: (): unknown => [],
    get selection() {
      return app.selectionImpl();
    },
    brightnessImpl: (): unknown => 0.3,
    get generalPreferences() {
      return { uiBrightnessPreference: app.brightnessImpl() };
    },
    addEventListener: vi.fn(),
    actions: [] as Array<{ id: number; area: string; isValid?: boolean }>,
    actionListeners: new Map<number, Array<[string, () => void]>>(),
    menuActions: {
      everyItem: () => ({
        get area() {
          return app.actions.map((a) => a.area);
        },
        get id() {
          return app.actions.map((a) => a.id);
        },
      }),
      itemByID: (id: number) => {
        const a = app.actions.find((x) => x.id === id);
        return {
          isValid: a !== undefined && a.isValid !== false,
          addEventListener: (type: string, fn: () => void) => {
            const list = app.actionListeners.get(id) ?? [];
            list.push([type, fn]);
            app.actionListeners.set(id, list);
          },
        };
      },
    } as unknown,
  };
  const menuActions = app.menuActions;
  const store = {
    recordEntry: vi.fn(),
    recordResult: vi.fn(),
    getSettings: vi.fn(() => ({
      initScripts: { uxp: "", extendscript: "" },
      undoPerCommand: false,
    })),
    updateSettings: vi.fn(),
    getInitScript: vi.fn((_engine: string) => ""),
    readInitScripts: vi.fn(() => ({ uxp: "", extendscript: "" })),
    setInitScript: vi.fn(),
    getState: vi.fn(() => ({ entries: [], inputHistory: [], settings: {} })),
    clearEntries: vi.fn(),
    clearHistory: vi.fn(),
  };
  const dictionary = {
    generating: false,
    readCache: vi.fn((): string | null => '{"format":1}'),
    store: {} as Record<string, unknown>,
    answer: vi.fn(),
  };
  dictionary.store = { readCache: () => dictionary.readCache() };
  return {
    app,
    menuActions,
    store,
    dictionary,
    executeCommand: vi.fn(),
    abandonRun: vi.fn(() => true),
    runInspect: vi.fn(),
    runRender: vi.fn(),
    runHighlight: vi.fn(),
    runOutline: vi.fn(),
    runSandboxOpen: vi.fn(),
    runSandboxClose: vi.fn(),
    openPreferences: vi.fn(),
    sendThemeToPreferences: vi.fn(),
    openExternal: vi.fn(),
    useInitFolder: vi.fn(),
    /**
     * The usage-data client: null, as in every build that is not a release, or a fake.
     */
    usage: null as null | Record<string, ReturnType<typeof vi.fn>>,
    scanner: { deps: null as null | Record<string, any>, refresh: vi.fn() },
  };
});

vi.mock("indesign", () => ({
  app: h.app,
  Application: { AFTER_SELECTION_CHANGED: "afterSelectionChanged" },
  ZoomOptions: { FIT_PAGE: "fitPage", FIT_SPREAD: "fitSpread" },
}));
vi.mock("./console/state-store", () => ({
  getStateStore: () => h.store,
  useInitFolder: h.useInitFolder,
}));
vi.mock("./console/executor", () => ({ executeCommand: h.executeCommand }));
vi.mock("./console/run-script", () => ({
  runScript: vi.fn(),
  abandonRun: h.abandonRun,
  runInspect: h.runInspect,
  runRender: h.runRender,
  runHighlight: h.runHighlight,
  runOutline: h.runOutline,
  runSandboxOpen: h.runSandboxOpen,
  runSandboxClose: h.runSandboxClose,
}));
vi.mock("./inspector/host", () => ({
  getDictionaryStore: () => ({ store: h.dictionary.store, folder: "C:\\data" }),
  answerDictionaryRequest: h.dictionary.answer,
  isDictionaryBusy: () => h.dictionary.generating,
}));
vi.mock("./external", () => ({
  WEBSITE_URL: "https://www.krommatine.eu/",
  openExternal: h.openExternal,
}));
vi.mock("./usage", () => ({
  getUsage: () => h.usage,
  runFeature: (engine: string) => `console_runs_${engine}`,
  AGENT_RUN_FEATURE: "agent_runs",
  INSPECTOR_PAGE_FEATURE: "inspector_pages",
}));
vi.mock("./agents/scanner", () => ({
  AgentScanner: class {
    constructor(deps: Record<string, any>) {
      h.scanner.deps = deps;
    }
    refresh(force?: boolean) {
      h.scanner.refresh(force);
    }
  },
}));
vi.mock("./preferences/dialog", () => ({
  openPreferences: h.openPreferences,
  sendThemeToPreferences: h.sendThemeToPreferences,
}));

type Sent = { action: string; payload: unknown };

let sent: Sent[];
let webview: HTMLElement & { postMessage?: (m: Sent) => void };
let themeListeners: Array<() => void>;
let main: typeof import("./main");

function fromUi(action: string, payload: unknown = null) {
  const ev = new Event("message") as Event & { message: string };
  ev.message = JSON.stringify({ action, payload });
  webview.dispatchEvent(ev);
}

const sentOf = (action: string) => sent.filter((m) => m.action === action).map((m) => m.payload);
const flush = () => new Promise((r) => setTimeout(r, 0));

const item = (name: string, isValid = true) => {
  class Named {
    isValid = isValid;
  }
  Object.defineProperty(Named, "name", { value: name });
  return new Named();
};

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  h.app.documents = { length: 0 };
  h.app.selectionImpl = () => {
    // As UXP does with no document open.
    if (h.app.documents.length === 0) throw new Error("No documents are open.");
    return [];
  };
  h.app.brightnessImpl = () => 0.3;
  h.app.actions = [
    { id: 39169, area: "Edit Menu:Preferences" },
    { id: 91232, area: "Edit Menu:Preferences" },
    { id: 12545, area: "Edit Menu:Preferences" },
    { id: 149001, area: "File menu:User Settings" },
    { id: 1, area: "Edit Menu" },
  ];
  h.app.actionListeners = new Map();
  h.app.menuActions = h.menuActions;
  h.dictionary.generating = false;
  h.usage = null;
  h.dictionary.readCache.mockImplementation(() => '{"format":1}');
  sent = [];
  webview = document.createElement("div");
  webview.id = "webview";
  webview.postMessage = (m) => sent.push(m);
  document.body.appendChild(webview);
  themeListeners = [];
  (document as any).theme = {
    onUpdated: { addListener: (f: () => void) => themeListeners.push(f) },
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  main = await import("./main");
});

afterEach(() => {
  // Every payload must survive JSON. types/messages.test.ts checks the types; this checks
  // the values, where a NaN or a live object behind `unknown` shows.
  for (const m of sent)
    expect(JSON.parse(JSON.stringify(m.payload ?? null))).toEqual(m.payload ?? null);
  webview.remove();
  delete (document as any).theme;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function selectionListener(): () => void {
  expect(h.app.addEventListener).toHaveBeenCalledTimes(1);
  const [type, fn] = h.app.addEventListener.mock.calls[0];
  expect(type).toBe("afterSelectionChanged");
  return fn;
}

/** InDesign fires the listener; the send comes on the next tick. */
function fireSelection(): void {
  vi.useFakeTimers();
  selectionListener()();
  vi.runOnlyPendingTimers();
}

describe("extractSelectionLabel", () => {
  it("is null with no document open, without touching app.selection", () => {
    const read = vi.fn(h.app.selectionImpl);
    h.app.selectionImpl = read;
    expect(main.extractSelectionLabel()).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("is null for an empty selection", () => {
    h.app.documents = { length: 1 };
    h.app.selectionImpl = () => [];
    expect(main.extractSelectionLabel()).toBeNull();
  });

  it("is null for an invalid selected object", () => {
    h.app.documents = { length: 1 };
    h.app.selectionImpl = () => [item("Rectangle", false)];
    expect(main.extractSelectionLabel()).toBeNull();
  });

  it("is null when the first slot is empty", () => {
    h.app.documents = { length: 1 };
    h.app.selectionImpl = () => [undefined];
    expect(main.extractSelectionLabel()).toBeNull();
  });

  it("is the class name of a valid selection", () => {
    h.app.documents = { length: 1 };
    h.app.selectionImpl = () => [item("TextFrame"), item("Oval")];
    expect(main.extractSelectionLabel()).toBe("TextFrame");
  });
});

describe("the selection listener sends out of the event", () => {
  // InDesign can fire it inside a synchronous ExtendScript doScript that changes the front window.
  // Reading the selection and posting from there stalls every later message to the page.
  beforeEach(() => {
    vi.useFakeTimers();
    main.loadComm("webview");
    sent = [];
    h.app.documents = { length: 1 };
  });

  it("reads and posts nothing inside the event, and one SELECTION_CHANGED after it", () => {
    const read = vi.fn(() => [item("TextFrame")]);
    h.app.selectionImpl = read;
    selectionListener()();
    expect(read).not.toHaveBeenCalled();
    expect(sentOf("SELECTION_CHANGED")).toEqual([]);
    vi.runOnlyPendingTimers();
    expect(sentOf("SELECTION_CHANGED")).toEqual(["TextFrame"]);
  });

  it("merges the events of one tick into one send, with the selection as it is then", () => {
    h.app.selectionImpl = () => [item("Rectangle")];
    const listener = selectionListener();
    listener();
    listener();
    h.app.selectionImpl = () => [item("Oval")];
    listener();
    vi.runOnlyPendingTimers();
    expect(sentOf("SELECTION_CHANGED")).toEqual(["Oval"]);
  });

  it("an event after the send schedules a new one", () => {
    h.app.selectionImpl = () => [item("Rectangle")];
    const listener = selectionListener();
    listener();
    vi.runOnlyPendingTimers();
    h.app.selectionImpl = () => [];
    listener();
    vi.runOnlyPendingTimers();
    expect(sentOf("SELECTION_CHANGED")).toEqual(["Rectangle", null]);
  });

  it("a read that throws in the deferred send does not escape, and the next event still sends (negative)", () => {
    h.app.selectionImpl = () => {
      throw new Error("No document windows are open.");
    };
    const listener = selectionListener();
    listener();
    expect(() => vi.runOnlyPendingTimers()).not.toThrow();
    expect(console.warn).toHaveBeenCalled();
    expect(sentOf("SELECTION_CHANGED")).toEqual([]);
    h.app.selectionImpl = () => [item("TextFrame")];
    listener();
    vi.runOnlyPendingTimers();
    expect(sentOf("SELECTION_CHANGED")).toEqual(["TextFrame"]);
  });
});

describe("getRealColorTheme", () => {
  it.for([
    [-1, "darkest"],
    [0, "darkest"],
    [0.5, "dark"],
    [0.51, "light"],
    [1, "lightest"],
  ] as const)("brightness %s is %s", ([b, theme]) => {
    h.app.brightnessImpl = () => b;
    expect(main.getRealColorTheme()).toBe(theme);
  });

  it.for([NaN, undefined, "0.5"])("falls back to dark for brightness %s", (b) => {
    h.app.brightnessImpl = () => b;
    expect(main.getRealColorTheme()).toBe("dark");
  });
});

describe("loadComm with no document open", () => {
  it("sends the theme, and SELECTION_CHANGED as null, without throwing", () => {
    expect(() => main.loadComm("webview")).not.toThrow();
    expect(sentOf("THEME_CHANGED")).toEqual(["dark"]);
    expect(sentOf("SELECTION_CHANGED")).toEqual([null]);
  });

  it("the selection listener sends null and does not throw", () => {
    main.loadComm("webview");
    sent = [];
    expect(() => fireSelection()).not.toThrow();
    expect(sentOf("SELECTION_CHANGED")).toEqual([null]);
  });

  it("the selection listener follows a document opening", () => {
    main.loadComm("webview");
    sent = [];
    h.app.documents = { length: 1 };
    h.app.selectionImpl = () => [item("Rectangle")];
    fireSelection();
    expect(sentOf("SELECTION_CHANGED")).toEqual(["Rectangle"]);
  });
});

describe("PANEL_READY: the page asks for what it lost at loadstop", () => {
  it("answers the current theme and selection", () => {
    main.loadComm("webview");
    sent = [];
    h.app.brightnessImpl = () => 1;
    h.app.documents = { length: 1 };
    h.app.selectionImpl = () => [item("Rectangle")];
    fromUi("PANEL_READY");
    expect(sent).toEqual([
      { action: "THEME_CHANGED", payload: "lightest" },
      { action: "SELECTION_CHANGED", payload: "Rectangle" },
      // Null tells the page that this build has no usage data, so it shows no form.
      { action: "TELEMETRY_STATE", payload: null },
    ]);
  });

  it("a throwing theme read does not escape the receiver (negative)", () => {
    main.loadComm("webview");
    sent = [];
    h.app.brightnessImpl = () => {
      throw new Error("preferences unavailable");
    };
    expect(() => fromUi("PANEL_READY")).not.toThrow();
    expect(sentOf("THEME_CHANGED")).toEqual([]);
    expect(console.warn).toHaveBeenCalled();
  });

  it("does not tell the Preferences dialog (negative)", () => {
    main.loadComm("webview");
    h.sendThemeToPreferences.mockClear();
    fromUi("PANEL_READY");
    expect(h.sendThemeToPreferences).not.toHaveBeenCalled();
  });
});

describe("listeners never throw into InDesign", () => {
  it("a throwing theme read neither escapes loadComm nor stops the selection", () => {
    h.app.brightnessImpl = () => {
      throw new Error("preferences unavailable");
    };
    expect(() => main.loadComm("webview")).not.toThrow();
    expect(sentOf("THEME_CHANGED")).toEqual([]);
    expect(sentOf("SELECTION_CHANGED")).toEqual([null]);
    expect(console.warn).toHaveBeenCalled();
  });

  it("a throwing theme read inside the theme listener does not escape", () => {
    main.loadComm("webview");
    h.app.brightnessImpl = () => {
      throw new Error("preferences unavailable");
    };
    expect(themeListeners).toHaveLength(1);
    expect(() => themeListeners[0]()).not.toThrow();
  });

  it("the theme listener re-sends the theme", () => {
    main.loadComm("webview");
    sent = [];
    h.app.brightnessImpl = () => 1;
    themeListeners[0]();
    expect(sentOf("THEME_CHANGED")).toEqual(["lightest"]);
  });

  // InDesign fires no onUpdated between light and very light. So the theme is also sent
  // when the Preferences dialog closes, on its menu actions' afterInvoke.
  const BRIGHTNESS = { darkest: 0, dark: 0.5, light: 0.51, lightest: 1 } as const;
  const THEMES = Object.keys(BRIGHTNESS) as Array<keyof typeof BRIGHTNESS>;
  const switches = THEMES.flatMap((a) => THEMES.filter((b) => b !== a).map((b) => [a, b] as const));

  const afterInvoke = (id: number) =>
    (h.app.actionListeners.get(id) ?? []).filter(([t]) => t === "afterInvoke").map(([, fn]) => fn);

  it("afterInvoke is added once to each Preferences action and to Import User Settings", () => {
    main.loadComm("webview");
    main.loadComm("webview");
    expect([...h.app.actionListeners.keys()].sort((a, b) => a - b)).toEqual([
      12545, 39169, 91232, 149001,
    ]);
    for (const id of [12545, 39169, 91232, 149001]) expect(afterInvoke(id)).toHaveLength(1);
    // No other action gets a listener.
    expect(afterInvoke(1)).toEqual([]);
  });

  it.for(switches)(
    "closing the Preferences dialog sends %s -> %s with no onUpdated event",
    { tags: ["regression"] },
    ([from, to]) => {
      h.app.brightnessImpl = () => BRIGHTNESS[from];
      main.loadComm("webview");
      expect(sentOf("THEME_CHANGED")).toEqual([from]);
      h.app.brightnessImpl = () => BRIGHTNESS[to];
      afterInvoke(91232)[0]();
      expect(sentOf("THEME_CHANGED")).toEqual([from, to]);
    },
  );

  it("a Preferences action that leaves the theme unchanged sends nothing (negative)", () => {
    main.loadComm("webview");
    sent = [];
    afterInvoke(39169)[0]();
    afterInvoke(12545)[0]();
    expect(sentOf("THEME_CHANGED")).toEqual([]);
  });

  it("no timer re-sends the theme (negative)", () => {
    vi.useFakeTimers();
    main.loadComm("webview");
    sent = [];
    h.app.brightnessImpl = () => 1;
    vi.advanceTimersByTime(60_000);
    expect(sentOf("THEME_CHANGED")).toEqual([]);
  });

  it("a throwing brightness read inside afterInvoke does not escape (negative)", () => {
    main.loadComm("webview");
    h.app.brightnessImpl = () => {
      throw new Error("boom");
    };
    expect(() => afterInvoke(91232)[0]()).not.toThrow();
  });

  it.for<[string, () => unknown]>([
    ["no menuActions", () => undefined],
    [
      "menuActions that throws",
      () => ({
        everyItem: () => {
          throw new Error("boom");
        },
      }),
    ],
    [
      "plural reads that are not arrays",
      () => ({ everyItem: () => ({ area: "x", id: 1 }), itemByID: () => ({ isValid: false }) }),
    ],
  ])("with %s, loadComm still wires the panel (negative)", ([, make]) => {
    h.app.menuActions = make();
    expect(() => main.loadComm("webview")).not.toThrow();
    expect(sentOf("THEME_CHANGED")).toEqual(["dark"]);
    expect(themeListeners).toHaveLength(1);
    expect(h.app.addEventListener).toHaveBeenCalledTimes(1);
  });

  it("the ids are hooked even when the areas read otherwise", () => {
    h.app.actions = h.app.actions.map((a) => ({ ...a, area: "Menu InDesign:Réglages" }));
    main.loadComm("webview");
    expect([...h.app.actionListeners.keys()].sort((a, b) => a - b)).toEqual([39169, 91232, 149001]);
  });

  it("a selection read that throws anyway (a document is open) does not escape", () => {
    main.loadComm("webview");
    h.app.documents = { length: 1 };
    h.app.selectionImpl = () => {
      throw new Error("modal dialog open");
    };
    expect(() => fireSelection()).not.toThrow();
    expect(console.warn).toHaveBeenCalled();
  });

  it("a missing document.theme does not stop loadComm", () => {
    delete (document as any).theme;
    expect(() => main.loadComm("webview")).not.toThrow();
    expect(sentOf("SELECTION_CHANGED")).toEqual([null]);
  });

  it("a missing webview element is a warning, not a throw", () => {
    expect(() => main.loadComm("nope")).not.toThrow();
    expect(h.app.addEventListener).not.toHaveBeenCalled();
  });
});

describe("receivers", () => {
  const goodRequest = {
    requestId: "r1",
    engine: "uxp",
    code: "1+1",
    input: "1+1",
  };
  const okResult: ExecuteResult = {
    requestId: "r1",
    engine: "uxp",
    ok: true,
    result: { dataType: "NUMBER", response: 2 },
    logs: [],
    durationMs: 1,
  };

  beforeEach(() => {
    main.loadComm("webview");
    sent = [];
  });

  it("EXECUTE runs a valid request and answers with its result", async () => {
    h.executeCommand.mockResolvedValue(okResult);
    fromUi("EXECUTE", goodRequest);
    await flush();
    expect(h.store.recordEntry).toHaveBeenCalledTimes(1);
    expect(sentOf("EXEC_RESULT")).toEqual([okResult]);
    expect(h.store.recordResult).toHaveBeenCalledWith(okResult);
  });

  it("a run that sets light -> very light sends the theme after its result", async () => {
    h.app.brightnessImpl = () => 0.51;
    main.loadComm("webview");
    sent = [];
    h.executeCommand.mockImplementation(async () => {
      h.app.brightnessImpl = () => 1;
      return okResult;
    });
    fromUi("EXECUTE", goodRequest);
    await flush();
    expect(sent.map((m) => m.action).slice(-2)).toEqual(["EXEC_RESULT", "THEME_CHANGED"]);
    expect(sentOf("THEME_CHANGED")).toEqual(["lightest"]);
  });

  it("a run that leaves the theme alone sends no theme (negative)", async () => {
    h.executeCommand.mockResolvedValue(okResult);
    fromUi("EXECUTE", goodRequest);
    await flush();
    expect(sentOf("THEME_CHANGED")).toEqual([]);
  });

  it("a brightness read that throws after a run still records the result (negative)", async () => {
    h.executeCommand.mockImplementation(async () => {
      h.app.brightnessImpl = () => {
        throw new Error("boom");
      };
      return okResult;
    });
    fromUi("EXECUTE", goodRequest);
    await flush();
    expect(sentOf("EXEC_RESULT")).toEqual([okResult]);
    expect(h.store.recordResult).toHaveBeenCalledWith(okResult);
  });

  it.for([
    [7, 7],
    [undefined, 4],
    [0, 4],
    ["6", 4],
  ] as const)("EXECUTE sends the stored maxDepth %j as %j", async ([stored, sentDepth]) => {
    const settings = { initScripts: { uxp: "", extendscript: "" }, undoPerCommand: false };
    h.store.getSettings.mockReturnValue({ ...settings, maxDepth: stored } as never);
    try {
      h.executeCommand.mockResolvedValue(okResult);
      fromUi("EXECUTE", goodRequest);
      await flush();
      const deps = h.executeCommand.mock.calls[0][1] as { getMaxDepth(): number };
      expect(deps.getMaxDepth()).toBe(sentDepth);
    } finally {
      h.store.getSettings.mockReturnValue(settings);
    }
  });

  it("EXECUTE's init script is the file's, read at run time, not the stored copy", async () => {
    h.store.getInitScript.mockImplementation((engine: string) => `init of ${engine}`);
    try {
      h.executeCommand.mockResolvedValue(okResult);
      fromUi("EXECUTE", goodRequest);
      await flush();
      const deps = h.executeCommand.mock.calls[0][1] as { getInitScript(e: string): string };
      expect(deps.getInitScript("extendscript")).toBe("init of extendscript");
      expect(h.store.getInitScript).toHaveBeenCalledWith("extendscript");
    } finally {
      h.store.getInitScript.mockImplementation(() => "");
    }
  });

  it("EXECUTE answers an EXEC_RESULT error when executeCommand rejects", async () => {
    h.executeCommand.mockRejectedValue(new Error("executor exploded"));
    fromUi("EXECUTE", goodRequest);
    await flush();
    expect(sentOf("EXEC_RESULT")).toMatchObject([
      {
        requestId: "r1",
        engine: "uxp",
        ok: false,
        error: { dataType: "ERROR", response: { message: "executor exploded" } },
      },
    ]);
  });

  it("EXECUTE still answers when persisting the entry throws", async () => {
    h.store.recordEntry.mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    fromUi("EXECUTE", goodRequest);
    await flush();
    expect(h.executeCommand).not.toHaveBeenCalled();
    expect(sentOf("EXEC_RESULT")).toMatchObject([
      { requestId: "r1", ok: false, error: { response: { message: "disk full" } } },
    ]);
  });

  it("EXECUTE answers first even if recording the result throws", async () => {
    h.executeCommand.mockResolvedValue(okResult);
    h.store.recordResult.mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    fromUi("EXECUTE", goodRequest);
    await flush();
    expect(sentOf("EXEC_RESULT")).toEqual([okResult]);
    expect(console.warn).toHaveBeenCalled();
  });

  it("a malformed EXECUTE with a requestId is answered with an error, not run", async () => {
    fromUi("EXECUTE", { requestId: "r2", engine: "python", code: "x", input: "x" });
    await flush();
    expect(h.executeCommand).not.toHaveBeenCalled();
    expect(h.store.recordEntry).not.toHaveBeenCalled();
    expect(sentOf("EXEC_RESULT")).toMatchObject([
      { requestId: "r2", engine: "extendscript", ok: false },
    ]);
  });

  it.for([null, "code", 42, [], { engine: "uxp", code: "x", input: "x" }])(
    "a malformed EXECUTE without a requestId (%j) is dropped",
    async (payload) => {
      expect(() => fromUi("EXECUTE", payload)).not.toThrow();
      await flush();
      expect(h.executeCommand).not.toHaveBeenCalled();
      expect(sentOf("EXEC_RESULT")).toEqual([]);
    },
  );

  describe("STOP_WAITING", () => {
    function holdRun(req: Record<string, unknown>) {
      let settle: (r: ExecuteResult) => void = () => {};
      h.executeCommand.mockReturnValueOnce(new Promise<ExecuteResult>((r) => (settle = r)));
      fromUi("EXECUTE", req);
      return settle;
    }

    it("naming the UXP run in flight stops waiting for it", async () => {
      const settle = holdRun(goodRequest);
      await flush();
      fromUi("STOP_WAITING", { requestId: "r1" });
      expect(h.abandonRun).toHaveBeenCalledTimes(1);
      settle({ ...okResult, ok: false, abandoned: true });
      await flush();
      expect(sentOf("EXEC_RESULT")).toMatchObject([{ requestId: "r1", abandoned: true }]);
    });

    it("another run's id, or one whose run has ended, does nothing (negative)", async () => {
      const settle = holdRun(goodRequest);
      await flush();
      fromUi("STOP_WAITING", { requestId: "r0" });
      settle(okResult);
      await flush();
      fromUi("STOP_WAITING", { requestId: "r1" });
      expect(h.abandonRun).not.toHaveBeenCalled();
    });

    it("a second request while the first runs does not take its place (negative)", async () => {
      const settle = holdRun(goodRequest);
      await flush();
      const busy = { ...okResult, requestId: "r2", ok: false };
      h.executeCommand.mockResolvedValueOnce(busy);
      fromUi("EXECUTE", { ...goodRequest, requestId: "r2" });
      await flush();
      fromUi("STOP_WAITING", { requestId: "r2" });
      expect(h.abandonRun).not.toHaveBeenCalled();
      fromUi("STOP_WAITING", { requestId: "r1" });
      expect(h.abandonRun).toHaveBeenCalledTimes(1);
      settle(okResult);
      await flush();
    });

    it("an ExtendScript run is never given up on (negative)", async () => {
      const settle = holdRun({ ...goodRequest, engine: "extendscript" });
      await flush();
      fromUi("STOP_WAITING", { requestId: "r1" });
      expect(h.abandonRun).not.toHaveBeenCalled();
      settle(okResult);
      await flush();
    });

    it.for([null, "r1", 42, [], {}, { requestId: 1 }, { requestId: "" }])(
      "a malformed STOP_WAITING (%j) is ignored (negative)",
      async (payload) => {
        const settle = holdRun(goodRequest);
        await flush();
        expect(() => fromUi("STOP_WAITING", payload)).not.toThrow();
        expect(h.abandonRun).not.toHaveBeenCalled();
        settle(okResult);
        await flush();
      },
    );
  });

  it("PERSIST_SETTINGS stores valid settings", () => {
    const settings = {
      engine: "uxp",
      fontSize: 14,
      initScripts: { uxp: "", extendscript: "" },
      undoPerCommand: false,
      transpileBypass: false,
    };
    fromUi("PERSIST_SETTINGS", settings);
    expect(h.store.updateSettings).toHaveBeenCalledWith(settings);
  });

  it.for([0, -1, 2.5, "4", 1000])(
    "PERSIST_SETTINGS ignores settings whose maxDepth is %j",
    (maxDepth) => {
      const settings = {
        engine: "uxp",
        fontSize: 14,
        initScripts: { uxp: "", extendscript: "" },
        undoPerCommand: false,
        transpileBypass: false,
        maxDepth,
      };
      expect(() => fromUi("PERSIST_SETTINGS", settings)).not.toThrow();
      expect(h.store.updateSettings).not.toHaveBeenCalled();
    },
  );

  it.for([null, "x", { engine: "uxp" }, { engine: "uxp", fontSize: 14, initScripts: null }])(
    "PERSIST_SETTINGS ignores a malformed payload (%j)",
    (payload) => {
      expect(() => fromUi("PERSIST_SETTINGS", payload)).not.toThrow();
      expect(h.store.updateSettings).not.toHaveBeenCalled();
    },
  );

  it("CLEAR_DISPLAY clears the listed engines", () => {
    fromUi("CLEAR_DISPLAY", { engines: ["uxp"] });
    expect(h.store.clearEntries).toHaveBeenCalledWith(["uxp"]);
  });

  it.for([null, {}, { engines: "uxp" }, { engines: ["uxp", "cobol"] }])(
    "CLEAR_DISPLAY with a malformed payload (%j) clears nothing",
    (payload) => {
      expect(() => fromUi("CLEAR_DISPLAY", payload)).not.toThrow();
      expect(h.store.clearEntries).not.toHaveBeenCalled();
    },
  );

  it("RESTORE_STATE, CLEAR_INPUT_HISTORY and PING do not throw when the store does", () => {
    h.store.getState.mockImplementationOnce(() => {
      throw new Error("corrupt");
    });
    h.store.clearHistory.mockImplementationOnce(() => {
      throw new Error("corrupt");
    });
    expect(() => fromUi("RESTORE_STATE")).not.toThrow();
    expect(() => fromUi("CLEAR_INPUT_HISTORY")).not.toThrow();
    fromUi("PING");
    expect(sentOf("PONG")).toHaveLength(1);
  });
});

describe("OPEN_PREFERENCES", () => {
  it("opens the dialog once per request, wired to the store and the panel", () => {
    main.loadComm("webview");
    fromUi("OPEN_PREFERENCES");
    expect(h.openPreferences).toHaveBeenCalledTimes(1);
    const host = h.openPreferences.mock.calls[0][0];
    expect(typeof host.files.load).toBe("function");
    expect(typeof host.files.save).toBe("function");
    const settings = { fontSize: 18 };
    h.store.getSettings.mockReturnValue(settings as never);
    expect(host.getSettings()).toBe(settings);
    host.updateSettings(settings);
    expect(h.store.updateSettings).toHaveBeenCalledWith(settings);
    expect(host.getTheme()).toBe("dark");
    host.settingsChanged(settings);
    expect(sentOf("SETTINGS_CHANGED")).toEqual([settings]);
  });

  it("reads and saves the init files through the store", () => {
    main.loadComm("webview");
    fromUi("OPEN_PREFERENCES");
    const host = h.openPreferences.mock.calls[0][0];
    h.store.readInitScripts.mockReturnValueOnce({ uxp: "u", extendscript: "e" });
    expect(host.readInitScripts()).toEqual({ uxp: "u", extendscript: "e" });
    host.setInitScript("uxp", "const x = 1;");
    expect(h.store.setInitScript).toHaveBeenCalledWith("uxp", "const x = 1;");
  });

  it("a dialog module that throws never escapes the receiver (negative)", () => {
    main.loadComm("webview");
    h.openPreferences.mockImplementation(() => {
      throw new Error("no dialog");
    });
    expect(() => fromUi("OPEN_PREFERENCES")).not.toThrow();
    expect(console.warn).toHaveBeenCalled();
  });

  it("the theme listener also tells the open dialog", () => {
    main.loadComm("webview");
    h.sendThemeToPreferences.mockClear();
    h.app.brightnessImpl = () => 1;
    themeListeners[0]();
    expect(sentOf("THEME_CHANGED").at(-1)).toBe("lightest");
    expect(h.sendThemeToPreferences).toHaveBeenCalledExactlyOnceWith("lightest");
  });
});

describe("loadComm twice (webview reload, hide/show)", () => {
  it("does not duplicate listeners or receivers, but re-sends the initial state", async () => {
    main.loadComm("webview");
    main.loadComm("webview");
    expect(h.app.addEventListener).toHaveBeenCalledTimes(1);
    expect(themeListeners).toHaveLength(1);
    expect(sentOf("THEME_CHANGED")).toHaveLength(2);
    expect(sentOf("SELECTION_CHANGED")).toHaveLength(2);

    h.executeCommand.mockResolvedValue({ requestId: "r1", ok: true, logs: [] });
    fromUi("EXECUTE", { requestId: "r1", engine: "uxp", code: "1", input: "1" });
    await flush();
    expect(h.executeCommand).toHaveBeenCalledTimes(1);
    expect(sentOf("EXEC_RESULT")).toHaveLength(1);
  });

  it("a new webview element gets a new bridge; InDesign listeners stay single", () => {
    main.loadComm("webview");
    webview.remove();
    webview = document.createElement("div");
    webview.id = "webview";
    webview.postMessage = (m) => sent.push(m);
    document.body.appendChild(webview);
    sent = [];
    main.loadComm("webview");
    expect(h.app.addEventListener).toHaveBeenCalledTimes(1);
    fromUi("PING");
    expect(sentOf("PONG")).toHaveLength(1);
    sent = [];
    fireSelection();
    expect(sentOf("SELECTION_CHANGED")).toEqual([null]);
  });
});

describe("the bridge size probe's receivers", () => {
  const storeUntouched = () => {
    for (const fn of Object.values(h.store)) expect(fn).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    main.loadComm("webview");
    sent = [];
  });

  it("PROBE_REQUEST answers with the payload, stamped sentAt, and never touches the store", () => {
    fromUi("PROBE_REQUEST", { probeId: "p1", shape: "string", size: 2048 });
    const [answer] = sentOf("PROBE_PAYLOAD") as ProbePayload[];
    expect(answer).toMatchObject({ probeId: "p1", ok: true, shape: "string", length: 2048 });
    expect(probeStringProblem(answer.data, 2048)).toBeNull();
    expect(typeof answer.sentAt).toBe("number");
    storeUntouched();
  });

  it("PROBE_REQUEST answers entries with their checksum", () => {
    fromUi("PROBE_REQUEST", { probeId: "p2", shape: "entries", size: 4096 });
    const [answer] = sentOf("PROBE_PAYLOAD") as ProbePayload[];
    expect(answer.ok).toBe(true);
    expect(probeEntriesProblem(answer.data, 4096, answer.checksum).problem).toBeNull();
    storeUntouched();
  });

  it.for([
    { probeId: "p", shape: "string", size: 0 },
    { probeId: "p", shape: "string", size: -1 },
    { probeId: "p", shape: "string", size: "1024" },
    { probeId: "p", shape: "string", size: PROBE_MAX_SIZE + 1 },
    { probeId: "p", shape: "string" },
    { probeId: "p", shape: 7, size: 10 },
  ])("a malformed PROBE_REQUEST with a probeId (%j) is refused, not built", (payload) => {
    expect(() => fromUi("PROBE_REQUEST", payload)).not.toThrow();
    const answers = sentOf("PROBE_PAYLOAD") as ProbePayload[];
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ probeId: "p", ok: false });
    expect(answers[0].data).toBeUndefined();
    storeUntouched();
  });

  it.for([null, "big", { shape: "string", size: 10 }, { probeId: "", shape: "string", size: 1 }])(
    "a PROBE_REQUEST with no probeId (%j) is dropped",
    (payload) => {
      expect(() => fromUi("PROBE_REQUEST", payload)).not.toThrow();
      expect(sentOf("PROBE_PAYLOAD")).toEqual([]);
      expect(console.warn).toHaveBeenCalled();
    },
  );

  it("PROBE_UPLOAD verifies the data and answers without echoing it", () => {
    fromUi("PROBE_UPLOAD", { probeId: "u1", shape: "string", size: 3000, data: probeString(3000) });
    const [verdict] = sentOf("PROBE_RECEIVED") as ProbeReceived[];
    expect(verdict).toMatchObject({ probeId: "u1", ok: true, length: 3000 });
    expect(typeof verdict.receivedAt).toBe("number");
    expect(verdict).not.toHaveProperty("data");
    storeUntouched();
  });

  it.for([
    [{ probeId: "u", shape: "string", size: 10, data: "ABCDEFGHIJ" }, /character|last/],
    [{ probeId: "u", shape: "string", size: 10 }, /not a string/],
    [{ probeId: "u", shape: "entries", size: 10, data: [] }, /entries, expected/],
    [{ probeId: "u", shape: "string", size: NaN, data: "" }, /not an integer/],
  ] as const)("a bad PROBE_UPLOAD (%j) is answered as failed", ([payload, problem]) => {
    fromUi("PROBE_UPLOAD", payload);
    const [verdict] = sentOf("PROBE_RECEIVED") as ProbeReceived[];
    expect(verdict.ok).toBe(false);
    expect(verdict.problem).toMatch(problem);
    storeUntouched();
  });

  it("PROBE_INIT_FOLDER points the init files at a scratch folder and back", () => {
    fromUi("PROBE_INIT_FOLDER", { folder: "C:\\scratch\\init" });
    expect(h.useInitFolder).toHaveBeenLastCalledWith("C:\\scratch\\init");
    fromUi("PROBE_INIT_FOLDER", { folder: null });
    expect(h.useInitFolder).toHaveBeenLastCalledWith(null);
    expect(sentOf("PROBE_INIT_FOLDER_SET")).toEqual([
      { folder: "C:\\scratch\\init" },
      { folder: null },
    ]);
  });

  it.for([null, "C:\\x", {}, { folder: 7 }, { folder: "" }, { folder: "  " }])(
    "a malformed PROBE_INIT_FOLDER (%j) changes nothing (negative)",
    (payload) => {
      h.useInitFolder.mockClear();
      expect(() => fromUi("PROBE_INIT_FOLDER", payload)).not.toThrow();
      expect(h.useInitFolder).not.toHaveBeenCalled();
      expect(sentOf("PROBE_INIT_FOLDER_SET")).toEqual([]);
    },
  );

  it("a PROBE_UPLOAD with no probeId is dropped", () => {
    fromUi("PROBE_UPLOAD", { shape: "string", size: 1, data: "A" });
    expect(sentOf("PROBE_RECEIVED")).toEqual([]);
  });

  it("a postMessage that throws (a payload too big to post) does not escape", () => {
    webview.postMessage = () => {
      throw new Error("too big");
    };
    expect(() =>
      fromUi("PROBE_REQUEST", { probeId: "p", shape: "string", size: 10 }),
    ).not.toThrow();
    expect(console.warn).toHaveBeenCalledWith("[cc3] PROBE_REQUEST failed:", expect.any(Error));
  });
});

describe("the Inspector's dictionary", () => {
  beforeEach(() => {
    main.loadComm("webview");
    sent = [];
  });

  it("PANEL_READY asks the dictionary for its status, answered to the page", () => {
    fromUi("PANEL_READY");
    expect(h.dictionary.answer).toHaveBeenCalledTimes(1);
    const [store, folder, action, send] = h.dictionary.answer.mock.calls[0];
    expect([store, folder, action]).toEqual([h.dictionary.store, "C:\\data", "status"]);
    send({ state: "checking" });
    expect(sentOf("DICTIONARY_STATUS")).toEqual([{ state: "checking" }]);
  });

  it.for(["status", "retry", "regenerate"])("DICTIONARY_REQUEST passes %s on", (action) => {
    fromUi("DICTIONARY_REQUEST", { action });
    expect(h.dictionary.answer.mock.calls[0][2]).toBe(action);
  });

  it.for([null, {}, { action: "wipe" }, "regenerate"])(
    "a malformed DICTIONARY_REQUEST (%j) does nothing (negative)",
    (payload) => {
      fromUi("DICTIONARY_REQUEST", payload);
      expect(h.dictionary.answer).not.toHaveBeenCalled();
    },
  );

  it("DICTIONARY_DATA_REQUEST answers with the cached text, or null", () => {
    fromUi("DICTIONARY_DATA_REQUEST");
    h.dictionary.readCache.mockImplementation(() => null);
    fromUi("DICTIONARY_DATA_REQUEST");
    expect(sentOf("DICTIONARY_DATA")).toEqual([{ text: '{"format":1}' }, { text: null }]);
  });

  it("a cache read that throws never escapes the receiver (negative)", () => {
    h.dictionary.readCache.mockImplementation(() => {
      throw new Error("disk gone");
    });
    expect(() => fromUi("DICTIONARY_DATA_REQUEST")).not.toThrow();
    expect(sentOf("DICTIONARY_DATA")).toEqual([]);
  });

  it("EXECUTE while the dictionary is generated is refused, not run and not recorded", async () => {
    h.dictionary.generating = true;
    fromUi("EXECUTE", { requestId: "r9", engine: "extendscript", code: "1", input: "1" });
    await flush();
    expect(h.executeCommand).not.toHaveBeenCalled();
    expect(h.store.recordEntry).not.toHaveBeenCalled();
    expect(sentOf("EXEC_RESULT")).toEqual([
      expect.objectContaining({
        requestId: "r9",
        ok: false,
        error: { dataType: "ERROR", response: { name: "Error", message: main.DICTIONARY_BUSY } },
      }),
    ]);
  });
});

// The host opens its own URL, whatever the message carries, and a failed open throws nothing into
// InDesign.
describe("OPEN_WEBSITE", () => {
  it("opens krommatine.eu, once per click", () => {
    main.loadComm("webview");
    fromUi("OPEN_WEBSITE");
    expect(h.openExternal).toHaveBeenCalledExactlyOnceWith("https://www.krommatine.eu/");
    fromUi("OPEN_WEBSITE");
    expect(h.openExternal).toHaveBeenCalledTimes(2);
  });

  it("a URL in the payload is ignored: the page cannot choose what the host opens", () => {
    main.loadComm("webview");
    fromUi("OPEN_WEBSITE", "file:///C:/Windows/System32/calc.exe");
    fromUi("OPEN_WEBSITE", { url: "https://example.com/" });
    expect(h.openExternal.mock.calls).toEqual([
      ["https://www.krommatine.eu/"],
      ["https://www.krommatine.eu/"],
    ]);
  });

  it("an open that throws does not escape the listener", () => {
    main.loadComm("webview");
    h.openExternal.mockImplementation(() => {
      throw new Error("shell unavailable");
    });
    expect(() => fromUi("OPEN_WEBSITE")).not.toThrow();
    expect(console.warn).toHaveBeenCalled();
  });

  it("sends nothing back to the page", () => {
    main.loadComm("webview");
    const before = sent.length;
    fromUi("OPEN_WEBSITE");
    expect(sent.length).toBe(before);
  });
});

// The page never tells the host what to open.
describe("usage data", () => {
  const VIEW = {
    ask: null,
    offered: [],
    choice: null,
    features: [],
    installId: null,
    forgetPending: false,
    lastSent: null,
    notice: null,
    beta: false,
  };
  const fakeUsage = () => ({
    view: vi.fn(() => VIEW),
    answer: vi.fn(async () => {}),
    change: vi.fn(async () => {}),
    count: vi.fn(),
    dismissNotice: vi.fn(),
    start: vi.fn(async () => {}),
    tick: vi.fn(async () => {}),
    onChange: vi.fn(),
  });

  it("the client starts once per plugin lifetime and its changes reach the panel", () => {
    const u = (h.usage = fakeUsage());
    main.loadComm("webview");
    main.loadComm("webview");
    expect(u.start).toHaveBeenCalledTimes(1);
    sent = [];
    (u.onChange.mock.calls[0][0] as () => void)();
    expect(sentOf("TELEMETRY_STATE")).toEqual([VIEW]);
  });

  it("PANEL_READY answers the client's state", () => {
    h.usage = fakeUsage();
    main.loadComm("webview");
    sent = [];
    fromUi("PANEL_READY");
    expect(sentOf("TELEMETRY_STATE")).toEqual([VIEW]);
  });

  it("the first-run answer reaches the client; a malformed one does not (negative)", async () => {
    const u = (h.usage = fakeUsage());
    main.loadComm("webview");
    fromUi("TELEMETRY_ANSWER", { share: true, fields: ["features"] });
    fromUi("TELEMETRY_ANSWER", { share: true, fields: ["email"] });
    fromUi("TELEMETRY_ANSWER", "yes");
    await flush();
    expect(u.answer.mock.calls).toEqual([[{ share: true, fields: ["features"] }]]);
  });

  it("a run is counted by its engine; an Inspector page by name, nothing else (negative)", async () => {
    const u = (h.usage = fakeUsage());
    h.executeCommand.mockResolvedValue({
      requestId: "r1",
      engine: "uxp",
      ok: true,
      logs: [],
      durationMs: 1,
    });
    main.loadComm("webview");
    fromUi("EXECUTE", { requestId: "r1", engine: "uxp", code: "1", input: "1" });
    fromUi("TELEMETRY_COUNT", { feature: "inspector_pages" });
    fromUi("TELEMETRY_COUNT", { feature: "console_runs_uxp" });
    fromUi("TELEMETRY_COUNT", null);
    await flush();
    expect(u.count.mock.calls).toEqual([["console_runs_uxp"], ["inspector_pages"]]);
  });

  describe("agent runs", () => {
    const base = { initScripts: { uxp: "", extendscript: "" }, undoPerCommand: false };
    const agentRun = {
      requestId: "a1",
      engine: "extendscript",
      code: "1",
      input: "1",
      origin: { kind: "agent", client: "claude-code" },
    };
    beforeEach(() => {
      h.executeCommand.mockResolvedValue({
        requestId: "a1",
        engine: "extendscript",
        ok: true,
        logs: [],
        durationMs: 1,
      });
    });
    afterEach(() => {
      h.store.getSettings.mockReturnValue(base);
    });

    it("an agent's accepted run counts as its engine's run and as an agent run", async () => {
      const u = (h.usage = fakeUsage());
      h.store.getSettings.mockReturnValue({ ...base, allowAgents: true } as never);
      main.loadComm("webview");
      fromUi("EXECUTE", agentRun);
      await flush();
      expect(u.count.mock.calls).toEqual([["console_runs_extendscript"], ["agent_runs"]]);
    });

    it("negative: the user's own console run is not an agent run", async () => {
      const u = (h.usage = fakeUsage());
      h.store.getSettings.mockReturnValue({ ...base, allowAgents: true } as never);
      main.loadComm("webview");
      fromUi("EXECUTE", { ...agentRun, origin: undefined });
      await flush();
      expect(u.count.mock.calls).toEqual([["console_runs_extendscript"]]);
    });

    it("negative: an agent's run refused by Allow agents counts nothing", async () => {
      const u = (h.usage = fakeUsage());
      h.store.getSettings.mockReturnValue({ ...base, allowAgents: false } as never);
      main.loadComm("webview");
      fromUi("EXECUTE", agentRun);
      await flush();
      expect(h.executeCommand).not.toHaveBeenCalled();
      expect(u.count).not.toHaveBeenCalled();
    });

    it("negative: the panel cannot count an agent run by name", async () => {
      const u = (h.usage = fakeUsage());
      main.loadComm("webview");
      fromUi("TELEMETRY_COUNT", { feature: "agent_runs" });
      await flush();
      expect(u.count).not.toHaveBeenCalled();
    });
  });

  it("a link opens the host's own URL; anything else opens nothing (negative)", () => {
    h.usage = fakeUsage();
    main.loadComm("webview");
    fromUi("TELEMETRY_OPEN", { link: "privacy" });
    fromUi("TELEMETRY_OPEN", { link: "https://evil.example" });
    fromUi("TELEMETRY_OPEN", null);
    expect(h.openExternal.mock.calls).toEqual([["https://www.krommatine.eu/privacy"]]);
  });

  it("the notice's close reaches the client", () => {
    const u = (h.usage = fakeUsage());
    main.loadComm("webview");
    fromUi("TELEMETRY_NOTICE_SEEN");
    expect(u.dismissNotice).toHaveBeenCalledTimes(1);
  });

  it("a build without the client answers null and ignores the rest (negative)", () => {
    main.loadComm("webview");
    sent = [];
    fromUi("PANEL_READY");
    fromUi("TELEMETRY_ANSWER", { share: true, fields: [] });
    fromUi("TELEMETRY_COUNT", { feature: "inspector_pages" });
    expect(sentOf("TELEMETRY_STATE")).toEqual([null]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("a failing choice from Preferences never escapes as a rejection (negative)", async () => {
    const u = (h.usage = fakeUsage());
    u.change.mockRejectedValue(new Error("disk gone"));
    main.loadComm("webview");
    fromUi("OPEN_PREFERENCES");
    const host = h.openPreferences.mock.calls[0][0];
    expect(() => host.changeTelemetry({ share: false, fields: [] })).not.toThrow();
    await flush();
    expect(console.warn).toHaveBeenCalled();
  });

  it("Preferences gets the client's state and applies its choice", () => {
    const u = (h.usage = fakeUsage());
    main.loadComm("webview");
    fromUi("OPEN_PREFERENCES");
    const host = h.openPreferences.mock.calls[0][0];
    expect(host.getTelemetry()).toBe(VIEW);
    h.openExternal.mockReset();
    host.openTelemetryLink("newsletter");
    expect(h.openExternal).toHaveBeenCalledWith("https://www.krommatine.eu/");
    host.changeTelemetry({ share: false, fields: [] });
    expect(u.change).toHaveBeenCalledWith({ share: false, fields: [] });
  });
});

describe("agents", () => {
  const agentRequest = {
    requestId: "a1",
    engine: "uxp",
    code: "1+1",
    input: "1+1",
    origin: { kind: "agent", client: "claude-code" },
  };
  const base = { initScripts: { uxp: "", extendscript: "" }, undoPerCommand: false };
  const allow = (on: boolean) =>
    h.store.getSettings.mockReturnValue({ ...base, allowAgents: on } as never);

  beforeEach(() => {
    main.loadComm("webview");
    sent = [];
    h.scanner.deps = null;
    (h.app as Record<string, unknown>).version = "20.5.5.119";
  });
  afterEach(() => {
    h.store.getSettings.mockReturnValue(base);
  });

  it("an agent's EXECUTE while off is refused: not run, not recorded", async () => {
    allow(false);
    fromUi("EXECUTE", agentRequest);
    await flush();
    expect(h.executeCommand).not.toHaveBeenCalled();
    expect(h.store.recordEntry).not.toHaveBeenCalled();
    expect(sentOf("EXEC_RESULT")).toMatchObject([
      { requestId: "a1", ok: false, error: { response: { message: main.AGENTS_OFF } } },
    ]);
  });

  it("an agent's EXECUTE while on is recorded with its origin, kept out of the input history", async () => {
    allow(true);
    h.executeCommand.mockResolvedValue({
      requestId: "a1",
      engine: "uxp",
      ok: true,
      logs: [],
      durationMs: 1,
    });
    fromUi("EXECUTE", agentRequest);
    await flush();
    expect(h.store.recordEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: "a1",
        origin: { kind: "agent", client: "claude-code" },
      }),
      false,
    );
    expect(h.executeCommand.mock.calls[0][0]).toMatchObject({ origin: agentRequest.origin });
  });

  it("an agent's sandbox EXECUTE is recorded as a sandbox run and gets the sandbox engines", async () => {
    allow(true);
    h.executeCommand.mockResolvedValue({
      requestId: "a1",
      engine: "uxp",
      ok: true,
      logs: [],
      durationMs: 1,
    });
    const sandbox = { path: "C:/Users/v/AppData/Local/Temp/cc3-sandbox-1.indd" };
    fromUi("EXECUTE", { ...agentRequest, sandbox });
    await flush();
    expect(h.store.recordEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: "a1",
        origin: { kind: "agent", client: "claude-code", sandbox: true },
      }),
      false,
    );
    const [req, deps] = h.executeCommand.mock.calls[0];
    expect(req).toMatchObject({ sandbox });
    expect(deps.sandbox).toEqual({
      open: h.runSandboxOpen,
      render: h.runRender,
      close: h.runSandboxClose,
    });
  });

  it("a sandbox EXECUTE from the user, or with a bad path, runs nothing (negative)", async () => {
    allow(true);
    const sandbox = { path: "C:/Users/v/AppData/Local/Temp/cc3-sandbox-1.indd" };
    fromUi("EXECUTE", { requestId: "u9", engine: "uxp", code: "1", input: "1", sandbox });
    fromUi("EXECUTE", { ...agentRequest, requestId: "a9", sandbox: { path: "C:/x/y.exe" } });
    await flush();
    expect(h.executeCommand).not.toHaveBeenCalled();
    expect(h.store.recordEntry).not.toHaveBeenCalled();
    const errors = (sentOf("EXEC_RESULT") as { requestId: string; ok: boolean; error: any }[]).map(
      (r) => [r.requestId, r.ok, r.error.response.message],
    );
    expect(errors).toEqual([
      ["u9", false, "Malformed EXECUTE request: a sandbox without an agent origin"],
      ["a9", false, "Malformed EXECUTE request: malformed sandbox"],
    ]);
  });

  it("the user's EXECUTE still goes into the input history, whatever Allow agents says (negative)", async () => {
    allow(false);
    h.executeCommand.mockResolvedValue({
      requestId: "u1",
      engine: "uxp",
      ok: true,
      logs: [],
      durationMs: 1,
    });
    fromUi("EXECUTE", { requestId: "u1", engine: "uxp", code: "1", input: "1" });
    await flush();
    expect(h.store.recordEntry).toHaveBeenCalledTimes(1);
    expect(h.store.recordEntry.mock.calls[0][1]).toBe(true);
    expect(h.store.recordEntry.mock.calls[0][0]).toMatchObject({ input: "1" });
    expect(h.store.recordEntry.mock.calls[0][0]).not.toHaveProperty("origin");
  });

  it("a malformed origin is refused as a malformed request", async () => {
    allow(true);
    fromUi("EXECUTE", { ...agentRequest, origin: { kind: "agent", client: "" } });
    await flush();
    expect(h.executeCommand).not.toHaveBeenCalled();
    expect(sentOf("EXEC_RESULT")).toMatchObject([{ requestId: "a1", ok: false }]);
  });

  it("AGENT_CALL for get_context while off answers the refusal", async () => {
    allow(false);
    fromUi("AGENT_CALL", { callId: "c1", tool: "get_context", args: {} });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([{ callId: "c1", error: main.AGENTS_OFF }]);
  });

  it("AGENT_CALL for get_context while on answers the context, with no document read", async () => {
    allow(true);
    fromUi("AGENT_CALL", { callId: "c2", tool: "get_context", args: {} });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toMatchObject([
      {
        callId: "c2",
        value: { indesign: { year: 2025 }, documents: [], selection: { total: 0, items: [] } },
      },
    ]);
  });

  it("a malformed AGENT_CALL for get_context is ignored", async () => {
    allow(true);
    fromUi("AGENT_CALL", { callId: 7, tool: "get_context", args: {} });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([]);
  });

  it("AGENT_CALL for inspect while off answers the refusal and runs nothing (negative)", async () => {
    allow(false);
    fromUi("AGENT_CALL", { callId: "i1", tool: "inspect", args: {} });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([{ callId: "i1", error: main.AGENTS_OFF }]);
    expect(h.runInspect).not.toHaveBeenCalled();
  });

  it("AGENT_CALL for inspect while on runs the engine with the page and answers the inspection", async () => {
    allow(true);
    const inspection = {
      target: { class: "Application", specifier: null },
      total: 1,
      offset: 0,
      kind: "properties",
      properties: [{ name: "version", value: "20.5" }],
    };
    h.runInspect.mockResolvedValueOnce({ ok: true, data: inspection });
    fromUi("AGENT_CALL", {
      callId: "i2",
      tool: "inspect",
      args: { property: "documents", limit: 3 },
    });
    await flush();
    expect(h.runInspect).toHaveBeenCalledWith({
      target: undefined,
      property: "documents",
      offset: 0,
      limit: 3,
    });
    expect(sentOf("AGENT_ANSWER")).toEqual([{ callId: "i2", value: inspection }]);
  });

  it("AGENT_CALL for inspect answers the engine's failure, and a throw, as errors (negative)", async () => {
    allow(true);
    h.runInspect.mockResolvedValueOnce({ ok: false, message: "Nothing has that specifier" });
    fromUi("AGENT_CALL", { callId: "i3", tool: "inspect", args: { target: "/document[@id=9]" } });
    await flush();
    h.runInspect.mockRejectedValueOnce(new Error("doScript failed"));
    fromUi("AGENT_CALL", { callId: "i4", tool: "inspect", args: {} });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([
      { callId: "i3", error: "Nothing has that specifier" },
      { callId: "i4", error: "doScript failed" },
    ]);
  });

  it("a malformed AGENT_CALL for inspect runs nothing, and is answered when it names its call (negative)", async () => {
    allow(true);
    fromUi("AGENT_CALL", { callId: "i5", tool: "inspect", args: { limit: 0 } });
    fromUi("AGENT_CALL", { callId: 7, tool: "inspect", args: {} });
    fromUi("AGENT_CALL", null);
    await flush();
    expect(h.runInspect).not.toHaveBeenCalled();
    expect(sentOf("AGENT_ANSWER")).toEqual([{ callId: "i5", error: "malformed inspect request" }]);
  });

  const RENDER_PATH = "C:/Users/v/AppData/Local/Temp/cc3-render-1.png";

  it("AGENT_CALL for render while off answers the refusal and runs nothing (negative)", async () => {
    allow(false);
    fromUi("AGENT_CALL", { callId: "r1", tool: "render", args: { path: RENDER_PATH } });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([{ callId: "r1", error: main.AGENTS_OFF }]);
    expect(h.runRender).not.toHaveBeenCalled();
  });

  it("AGENT_CALL for render while on runs the engine and answers the render", async () => {
    allow(true);
    const render = {
      document: { name: "Untitled-1", specifier: "/document[@id=1]" },
      page: { name: "2", position: 2, count: 2 },
      width: 612,
      height: 792,
      resolution: 72,
    };
    h.runRender.mockResolvedValueOnce({ ok: true, data: render });
    fromUi("AGENT_CALL", {
      callId: "r2",
      tool: "render",
      args: { path: RENDER_PATH, page: 2, size: 792 },
    });
    await flush();
    expect(h.runRender).toHaveBeenCalledWith({
      path: RENDER_PATH,
      document: undefined,
      page: 2,
      spread: false,
      size: 792,
    });
    expect(sentOf("AGENT_ANSWER")).toEqual([{ callId: "r2", value: render }]);
  });

  it("AGENT_CALL for render answers the engine's failure, and a throw, as errors (negative)", async () => {
    allow(true);
    h.runRender.mockResolvedValueOnce({ ok: false, message: "No document is open" });
    fromUi("AGENT_CALL", { callId: "r3", tool: "render", args: { path: RENDER_PATH } });
    await flush();
    h.runRender.mockRejectedValueOnce(new Error("doScript failed"));
    fromUi("AGENT_CALL", { callId: "r4", tool: "render", args: { path: RENDER_PATH } });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([
      { callId: "r3", error: "No document is open" },
      { callId: "r4", error: "doScript failed" },
    ]);
  });

  it("a malformed AGENT_CALL for render exports nothing, and is answered when it names its call (negative)", async () => {
    allow(true);
    fromUi("AGENT_CALL", { callId: "r5", tool: "render", args: { path: "relative.png" } });
    fromUi("AGENT_CALL", { callId: "r6", tool: "render", args: { path: "C:/x/y.exe" } });
    fromUi("AGENT_CALL", { callId: 7, tool: "render", args: { path: RENDER_PATH } });
    fromUi("AGENT_CALL", null);
    await flush();
    expect(h.runRender).not.toHaveBeenCalled();
    expect(sentOf("AGENT_ANSWER")).toEqual([
      { callId: "r5", error: "malformed render request" },
      { callId: "r6", error: "malformed render request" },
    ]);
  });

  it("AGENT_CALL for outline while off answers the refusal and reads nothing (negative)", async () => {
    allow(false);
    fromUi("AGENT_CALL", { callId: "o1", tool: "outline", args: {} });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([{ callId: "o1", error: main.AGENTS_OFF }]);
    expect(h.runOutline).not.toHaveBeenCalled();
  });

  it("AGENT_CALL for outline while on runs the engine with the default limit; its failures are errors", async () => {
    allow(true);
    h.runOutline.mockResolvedValueOnce({ ok: false, message: "No document is open" });
    fromUi("AGENT_CALL", { callId: "o2", tool: "outline", args: {} });
    await flush();
    h.runOutline.mockResolvedValueOnce({ ok: true, data: { not: "an outline" } });
    fromUi("AGENT_CALL", {
      callId: "o3",
      tool: "outline",
      args: { document: "/document[@id=1]", limit: 5 },
    });
    await flush();
    h.runOutline.mockRejectedValueOnce(new Error("doScript failed"));
    fromUi("AGENT_CALL", { callId: "o4", tool: "outline", args: {} });
    await flush();
    expect(h.runOutline.mock.calls.map((c) => c[0])).toEqual([
      { document: undefined, limit: 100 },
      { document: "/document[@id=1]", limit: 5 },
      { document: undefined, limit: 100 },
    ]);
    expect(sentOf("AGENT_ANSWER")).toEqual([
      { callId: "o2", error: "No document is open" },
      { callId: "o3", error: "The outline engine sent an answer that is not an outline" },
      { callId: "o4", error: "doScript failed" },
    ]);
  });

  it("a malformed AGENT_CALL for outline reads nothing, and is answered when it names its call (negative)", async () => {
    allow(true);
    fromUi("AGENT_CALL", { callId: "o5", tool: "outline", args: { limit: 0 } });
    fromUi("AGENT_CALL", { callId: "o6", tool: "outline", args: { limit: 501 } });
    fromUi("AGENT_CALL", { callId: "o7", tool: "outline", args: { document: "" } });
    fromUi("AGENT_CALL", { callId: 7, tool: "outline", args: {} });
    fromUi("AGENT_CALL", null);
    await flush();
    expect(h.runOutline).not.toHaveBeenCalled();
    expect(sentOf("AGENT_ANSWER")).toEqual([
      { callId: "o5", error: "malformed outline request" },
      { callId: "o6", error: "malformed outline request" },
      { callId: "o7", error: "malformed outline request" },
    ]);
  });

  const SHOWN = {
    document: { name: "Untitled-1", specifier: "/document[@id=1]" },
    target: { constructorName: "Rectangle", specifier: "/document[@id=1]//rectangle[@id=9]" },
    kind: "item",
    selected: true,
    page: "3",
  };

  it("AGENT_CALL for highlight while off answers the refusal and runs nothing (negative)", async () => {
    allow(false);
    fromUi("AGENT_CALL", {
      callId: "g1",
      tool: "highlight",
      args: { target: SHOWN.target.specifier },
    });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([{ callId: "g1", error: main.AGENTS_OFF }]);
    expect(h.runHighlight).not.toHaveBeenCalled();
  });

  it("AGENT_CALL for highlight runs the engine, then fits the window from the host", async () => {
    allow(true);
    const invoke = vi.fn();
    const fit = { isValid: true, enabled: true, invoke };
    Object.assign(h.app, {
      menuActions: { itemByID: vi.fn(() => fit) },
      activeWindow: { zoomPercentage: 610.4, zoom: vi.fn() },
    });
    try {
      h.runHighlight.mockResolvedValueOnce({ ok: true, data: SHOWN });
      fromUi("AGENT_CALL", {
        callId: "g2",
        tool: "highlight",
        args: { target: SHOWN.target.specifier },
      });
      await flush();
      expect(h.runHighlight).toHaveBeenCalledWith(SHOWN.target.specifier);
      expect(invoke).toHaveBeenCalledOnce();
      expect(sentOf("AGENT_ANSWER")).toEqual([
        { callId: "g2", value: { ...SHOWN, zoomed: true, zoom: 610 } },
      ]);
    } finally {
      delete (h.app as Record<string, unknown>).menuActions;
      delete (h.app as Record<string, unknown>).activeWindow;
    }
  });

  it("AGENT_CALL for highlight answers the engine's failure, and a throw, as errors (negative)", async () => {
    allow(true);
    h.runHighlight.mockResolvedValueOnce({ ok: false, message: "Nothing has that specifier" });
    fromUi("AGENT_CALL", { callId: "g3", tool: "highlight", args: { target: "/document[@id=1]" } });
    await flush();
    h.runHighlight.mockRejectedValueOnce(new Error("doScript failed"));
    fromUi("AGENT_CALL", { callId: "g4", tool: "highlight", args: { target: "/document[@id=1]" } });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([
      { callId: "g3", error: "Nothing has that specifier" },
      { callId: "g4", error: "doScript failed" },
    ]);
  });

  it("a malformed AGENT_CALL for highlight runs nothing, and is answered when it names its call (negative)", async () => {
    allow(true);
    fromUi("AGENT_CALL", { callId: "g5", tool: "highlight", args: { target: "" } });
    fromUi("AGENT_CALL", {
      callId: "g6",
      tool: "highlight",
      args: { target: "/document[@id=1]", zoom: "yes" },
    });
    fromUi("AGENT_CALL", { callId: 7, tool: "highlight", args: { target: "/document[@id=1]" } });
    fromUi("AGENT_CALL", null);
    await flush();
    expect(h.runHighlight).not.toHaveBeenCalled();
    expect(sentOf("AGENT_ANSWER")).toEqual([
      { callId: "g5", error: "malformed highlight request" },
      { callId: "g6", error: "malformed highlight request" },
    ]);
  });

  it("an AGENT_CALL naming an unknown tool is answered, and runs nothing (negative)", async () => {
    allow(true);
    const names = [undefined, "", "delete_all", 7, "constructor", "__proto__", "toString"];
    for (const [i, tool] of names.entries())
      fromUi("AGENT_CALL", { callId: `u${i}`, tool, args: {} });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual(
      names.map((_, i) => ({ callId: `u${i}`, error: "unknown agent tool" })),
    );
    expect(h.runInspect).not.toHaveBeenCalled();
    expect(h.runRender).not.toHaveBeenCalled();
  });

  it("an AGENT_CALL without a callId, or not an object, is ignored for any tool (negative)", async () => {
    allow(true);
    fromUi("AGENT_CALL", { tool: "get_context", args: {} });
    fromUi("AGENT_CALL", { callId: "", tool: "inspect", args: {} });
    fromUi("AGENT_CALL", { callId: 7, tool: "nope", args: {} });
    fromUi("AGENT_CALL", "get_context");
    fromUi("AGENT_CALL", undefined);
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([]);
    expect(h.runInspect).not.toHaveBeenCalled();
  });

  it("an AGENT_CALL whose args are missing or not an object is malformed, except get_context's (negative)", async () => {
    allow(true);
    fromUi("AGENT_CALL", { callId: "m1", tool: "inspect" });
    fromUi("AGENT_CALL", { callId: "m2", tool: "render", args: null });
    fromUi("AGENT_CALL", { callId: "m3", tool: "outline", args: "x" });
    fromUi("AGENT_CALL", { callId: "m4", tool: "get_context" });
    await flush();
    expect(h.runInspect).not.toHaveBeenCalled();
    expect(sentOf("AGENT_ANSWER")).toMatchObject([
      { callId: "m1", error: "malformed inspect request" },
      { callId: "m2", error: "malformed render request" },
      { callId: "m3", error: "malformed outline request" },
      { callId: "m4", value: { documents: [] } },
    ]);
  });

  it("an AGENT_CALL with an unknown tool is answered even while Allow agents is off", async () => {
    allow(false);
    fromUi("AGENT_CALL", { callId: "u9", tool: "nope", args: {} });
    await flush();
    expect(sentOf("AGENT_ANSWER")).toEqual([{ callId: "u9", error: "unknown agent tool" }]);
  });

  it("PANEL_READY makes the scanner send even unchanged; PERSIST_SETTINGS rescans", () => {
    fromUi("PANEL_READY");
    expect(h.scanner.refresh).toHaveBeenLastCalledWith(true);
    fromUi("PERSIST_SETTINGS", {
      ...base,
      engine: "uxp",
      fontSize: 14,
      transpileBypass: false,
      allowAgents: true,
    });
    expect(h.scanner.refresh).toHaveBeenLastCalledWith(undefined);
  });

  it("the scanner reads Allow agents from the store, and its helpers reach the panel with who it is", () => {
    fromUi("PANEL_READY");
    const deps = h.scanner.deps!;
    allow(true);
    expect(deps.allowed()).toBe(true);
    allow(false);
    expect(deps.allowed()).toBe(false);
    const helpers = [{ helperId: "h", port: 5, token: "t", client: "c" }];
    deps.send(helpers);
    expect(sentOf("AGENT_HELPERS")).toEqual([
      {
        panel: { year: 2025, appVersion: "20.5.5.119", major: 20, cc3Version: expect.any(String) },
        helpers,
      },
    ]);
  });

  it("no AGENT_HELPERS without a readable InDesign version (negative)", () => {
    (h.app as Record<string, unknown>).version = undefined;
    fromUi("PANEL_READY");
    h.scanner.deps!.send([]);
    expect(sentOf("AGENT_HELPERS")).toEqual([]);
  });

  it("a scanner that throws never escapes PANEL_READY", () => {
    h.scanner.refresh.mockImplementationOnce(() => {
      throw new Error("scan failed");
    });
    expect(() => fromUi("PANEL_READY")).not.toThrow();
    expect(sentOf("THEME_CHANGED")).toHaveLength(1);
  });
});
