import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ES_ENGINE } from "./preludes/es-prelude";
import { UXP_ENGINE } from "./preludes/uxp-prelude";
import { DICT_ENGINE } from "./preludes/dict-engine";
import { INSPECT_ENGINE } from "./preludes/inspect-engine";
import { RunAbandonedError } from "./abandoned";
import {
  abandonRun,
  runDictionary,
  runHighlight,
  runInspect,
  runOutline,
  runRender,
  runSandboxClose,
  runSandboxOpen,
  runScript,
} from "./run-script";
import { RENDER_ENGINE } from "./preludes/render-engine";
import { HIGHLIGHT_ENGINE } from "./preludes/highlight-engine";
import { SANDBOX_ENGINE } from "./preludes/sandbox-engine";
import { OUTLINE_ENGINE } from "./preludes/outline-engine";

const h = vi.hoisted(() => ({
  doScript: vi.fn(),
  bridge: "",
  /**
   * On: each bridge file is read from `files` by its native path. Off: every read gives `bridge`.
   */
  perPath: false,
  files: new Map<string, string>(),
  unlink: vi.fn(async (_p: string) => {}),
  dir: [] as unknown,
}));

/** A matcher, because the mock gives a new ScriptLanguage member on every read. */
const lang = (name: string) => expect.objectContaining({ name });

const BRIDGE = expect.stringMatching(/^C:\/tmp\/cc3-bridge-[0-9a-z]+-\d+\.txt$/);

vi.mock("indesign", () => ({
  app: { doScript: h.doScript },
  // As in UXP, every read gives a new object, so `===` between two reads is false.
  ScriptLanguage: {
    get JAVASCRIPT() {
      return { name: "JAVASCRIPT" };
    },
    get UXPSCRIPT() {
      return { name: "UXPSCRIPT" };
    },
  },
  UndoModes: { ENTIRE_SCRIPT: "ENTIRE_SCRIPT" },
}));
vi.mock("uxp", () => ({
  storage: {
    types: { file: "file" },
    localFileSystem: {
      createEntryWithUrl: async () => ({ nativePath: "C:\\tmp\\cc3-bridge.txt" }),
    },
  },
}));
vi.mock("fs", () => ({
  default: {
    writeFileSync: (p: string, d: string) => h.files.set(p, d),
    readFileSync: (p: string) => (h.perPath ? (h.files.get(p) ?? "") : h.bridge),
    unlink: h.unlink,
    readdirSync: () => h.dir,
  },
}));

const DONE = `${JSON.stringify({ t: "done", ok: true, result: { dataType: "NUMBER", response: 1 } })}\n`;

beforeEach(() => {
  h.doScript.mockReset();
  h.bridge = DONE; // the script "has run" by the time runScript reads the bridge
  h.perPath = false;
  h.files.clear();
  h.unlink.mockClear();
});

describe.each([
  ["extendscript", ES_ENGINE, lang("JAVASCRIPT")],
  ["uxp", UXP_ENGINE, lang("UXPSCRIPT")],
] as const)("runScript on %s", (engine, source, language) => {
  // args[7] and args[8], on UXP only: neither the command nor the init awaits.
  const sync = engine === "uxp" ? ["sync", "sync"] : [];
  // UXPSCRIPT ignores doScript's undo arguments, so its engine script needs the name in args[4].
  it("toggle on: ENTIRE_SCRIPT with the undo name, and the name in args[4]", async () => {
    const outcome = await runScript({ init: "i", code: "c" }, engine, {
      undoPerCommand: true,
      undoName: "tf.add()",
    });
    expect(outcome).toMatchObject({ ok: true });
    expect(h.doScript).toHaveBeenCalledTimes(1);
    expect(h.doScript).toHaveBeenCalledWith(
      source,
      language,
      [BRIDGE, "i", "c", false, "tf.add()", 4, 0, ...sync],
      "ENTIRE_SCRIPT",
      "tf.add()",
    );
  });

  it.for([undefined, ""])(
    "toggle on, undo name %j: the default label, in both places",
    async (name) => {
      // On UXP an empty name in args[4] would turn undo per command off.
      await runScript({ init: "", code: "c" }, engine, { undoPerCommand: true, undoName: name });
      const call = h.doScript.mock.calls[0];
      expect(call[2][4]).toBe("Console command");
      expect(call[4]).toBe("Console command");
    },
  );

  it("toggle off: no undo arguments, and an empty undo name in args[4]", async () => {
    await runScript({ init: "", code: "c" }, engine, { undoName: "ignored", resetSession: true });
    expect(h.doScript).toHaveBeenCalledWith(source, language, [
      BRIDGE,
      "",
      "c",
      true,
      "",
      4,
      0,
      ...sync,
    ]);
  });

  it.for([1, 6, 20])("sends maxDepth %j in args[5]", async (d) => {
    await runScript({ init: "", code: "c" }, engine, { maxDepth: d });
    expect(h.doScript.mock.calls[0][2][5]).toBe(d);
  });

  it.for([undefined, 0, -1, 2.5, 21, 1000, NaN, "6" as unknown as number])(
    "sends the default depth 4 for maxDepth %j",
    async (d) => {
      await runScript({ init: "", code: "c" }, engine, { maxDepth: d });
      expect(h.doScript.mock.calls[0][2][5]).toBe(4);
    },
  );

  it.for([1, 2, 40])("sends helperEndLine %j in args[6]", async (n) => {
    await runScript({ init: "", code: "c" }, engine, { helperEndLine: n });
    expect(h.doScript.mock.calls[0][2][6]).toBe(n);
  });

  it.for([undefined, 0, -1, 2.5, NaN, Infinity, "2" as unknown as number])(
    "sends 0 in args[6] for helperEndLine %j",
    async (n) => {
      await runScript({ init: "", code: "c" }, engine, { helperEndLine: n });
      expect(h.doScript.mock.calls[0][2][6]).toBe(0);
    },
  );

  // doScript damages an emoji, a lone surrogate and a NUL in an argument, but not in the undo name
  // (CC3-F35).
  it("sends every string argument encoded, and doScript's undo name as it is", async () => {
    const E = String.fromCodePoint(0x1f600);
    await runScript({ init: `var e = "${E}";`, code: `"%${E}\0"` }, engine, {
      undoPerCommand: true,
      undoName: `tf ${E}`,
    });
    const [, , args, , name] = h.doScript.mock.calls[0];
    expect(args).toEqual([
      BRIDGE,
      'var e = "%uD83D%uDE00";',
      '"%25%uD83D%uDE00%00"',
      false,
      "tf %uD83D%uDE00",
      4,
      0,
      ...sync,
    ]);
    expect(name).toBe(`tf ${E}`);
    for (const a of args) if (typeof a === "string") expect(a).toMatch(/^[\t\n\r\x20-\x7e]*$/);
  });
});

describe("runScript: whether the UXP command and init await", () => {
  const sent = async (init: string, code: string) => {
    await runScript({ init, code }, "uxp");
    return h.doScript.mock.calls[0][2].slice(7);
  };

  it.for([
    ["neither awaits", "", "Promise.resolve(1)", ["sync", "sync"]],
    ["the command awaits", "", "await f()", ["async", "sync"]],
    ["the init awaits", "const a = await f();", "a", ["sync", "async"]],
    ["an await in a nested async function only", "", "(async () => await f())()", ["sync", "sync"]],
    ["an await in a string only", "", "'await f()'", ["sync", "sync"]],
    ["a command that does not parse: the async body", "", "const ((", ["async", "sync"]],
  ] as const)("%s", async ([, init, code, flags]) => {
    expect(await sent(init, code)).toEqual(flags);
  });

  it("parses the code as sent, decoded: an await written with an emoji beside it", async () => {
    expect(await sent("", `await f("${String.fromCodePoint(0x1f600)}")`)).toEqual([
      "async",
      "sync",
    ]);
  });

  it("ExtendScript gets neither (negative)", async () => {
    await runScript({ init: "", code: "await f()" }, "extendscript");
    expect(h.doScript.mock.calls[0][2]).toHaveLength(7);
  });
});

describe("runScript: the UXP command's last value", () => {
  const sentCode = async (engine: "uxp" | "extendscript", init: string, code: string) => {
    await runScript({ init, code }, engine);
    const a = h.doScript.mock.calls[0][2];
    return { init: a[1], code: a[2], awaits: a.slice(7) };
  };

  it("UXP: a final expression statement is returned; the await flags are the code's", async () => {
    expect(await sentCode("uxp", "", "const a = await f();\na.b")).toEqual({
      init: "",
      code: "const a = await f();\nreturn (a.b);",
      awaits: ["async", "sync"],
    });
  });

  it("UXP: the init script is never rewritten (negative)", async () => {
    expect((await sentCode("uxp", "var a = 1;\na", "a")).init).toBe("var a = 1;\na");
  });

  it("ExtendScript: sent as it is, it gives its last value itself (negative)", async () => {
    expect((await sentCode("extendscript", "", "var a = 1;\na")).code).toBe("var a = 1;\na");
  });
});

describe("runScript: the done line's toasts", () => {
  it("passes them through as the script sent them, for the executor to check", async () => {
    h.bridge = `${JSON.stringify({ t: "done", ok: true, toasts: ["uxp-returned-promise", 7] })}
`;
    const outcome = await runScript({ init: "", code: "c" }, "uxp");
    expect(outcome.toasts).toEqual(["uxp-returned-promise", 7]);
  });

  it("none in the done line: none in the outcome (negative)", async () => {
    expect((await runScript({ init: "", code: "c" }, "uxp")).toasts).toBeUndefined();
  });
});

describe("runScript: $M on UXP raises uxp-no-session-memory", () => {
  it("a UXP command that uses $M: the toast, after the done line's own", async () => {
    expect((await runScript({ init: "", code: "$M.x = 1" }, "uxp")).toasts).toEqual([
      "uxp-no-session-memory",
    ]);
    h.bridge = `${JSON.stringify({ t: "done", ok: true, toasts: ["uxp-returned-promise"] })}
`;
    expect((await runScript({ init: "", code: "$M.p" }, "uxp")).toasts).toEqual([
      "uxp-returned-promise",
      "uxp-no-session-memory",
    ]);
  });

  it("raised for a failed command too: an empty $M is often why it failed", async () => {
    h.bridge = `${JSON.stringify({ t: "done", ok: false, error: { dataType: "ERROR" } })}
`;
    const outcome = await runScript({ init: "", code: "$M.doc.name" }, "uxp");
    expect(outcome).toMatchObject({ ok: false, toasts: ["uxp-no-session-memory"] });
  });

  it("ExtendScript keeps $M: no toast (negative)", async () => {
    expect(
      (await runScript({ init: "", code: "$M.x = 1" }, "extendscript")).toasts,
    ).toBeUndefined();
  });

  it("$M in the init only: no toast; it sets $M up afresh for every command (negative)", async () => {
    expect((await runScript({ init: "$M.x = 1", code: "1" }, "uxp")).toasts).toBeUndefined();
  });

  it("$M only in a string or the command's own $M: no toast (negative)", async () => {
    for (const code of ["'$M'", "const $M = {}; $M"])
      expect((await runScript({ init: "", code }, "uxp")).toasts).toBeUndefined();
  });
});

describe("runScript when doScript throws", () => {
  it("rejects with that error, and the next command can still run", async () => {
    h.doScript.mockImplementationOnce(() => {
      throw new Error("modal dialog is active");
    });
    await expect(
      runScript({ init: "", code: "c" }, "uxp", { undoPerCommand: true, undoName: "n" }),
    ).rejects.toThrow("modal dialog is active");
    await expect(runScript({ init: "", code: "c" }, "uxp")).resolves.toMatchObject({ ok: true });
  });
});

describe("runDictionary", () => {
  const done = (line: object) => `${JSON.stringify({ t: "done", ...line })}\n`;

  it("runs the dictionary engine in ExtendScript, mode and names encoded, no undo arguments", async () => {
    h.bridge = done({ ok: true, data: [{ n: "Page" }] });
    const outcome = await runDictionary("classes", ["Page", "Pages"]);
    expect(outcome).toEqual({ ok: true, data: [{ n: "Page" }] });
    expect(h.doScript).toHaveBeenCalledTimes(1);
    expect(h.doScript).toHaveBeenCalledWith(DICT_ENGINE, lang("JAVASCRIPT"), [
      BRIDGE,
      "classes",
      "Page\nPages",
    ]);
  });

  it("sends no names for the list", async () => {
    h.bridge = done({ ok: true, data: { classes: [] } });
    await runDictionary("list");
    expect(h.doScript.mock.calls[0][2]).toEqual([BRIDGE, "list", ""]);
  });

  it("reports the engine's error message, and a fallback for one without a message (negative)", async () => {
    h.bridge = done({
      ok: false,
      error: { dataType: "ERROR", response: { name: "Error", message: "no $.dictionary" } },
    });
    await expect(runDictionary("list")).resolves.toEqual({ ok: false, message: "no $.dictionary" });
    h.bridge = done({ ok: false, error: { dataType: "ERROR", response: {} } });
    await expect(runDictionary("list")).resolves.toEqual({
      ok: false,
      message: "The dictionary engine failed",
    });
  });

  it("rejects when the script wrote no done line, and the next call can still run (negative)", async () => {
    h.bridge = "";
    await expect(runDictionary("list")).rejects.toThrow("without reporting a result");
    h.bridge = done({ ok: true, data: 1 });
    await expect(runDictionary("list")).resolves.toEqual({ ok: true, data: 1 });
  });

  it("is refused while a console command runs, and the command is unharmed (negative)", async () => {
    // doScript returns at once for a UXP command; with an empty bridge, it has not finished.
    h.bridge = "";
    const command = runScript({ init: "", code: "c" }, "uxp");
    // Busy, not failed: the store asks again once the command is done.
    await expect(runDictionary("list")).resolves.toEqual({
      ok: false,
      busy: true,
      message: "A console command is already running",
    });
    h.bridge = DONE;
    await expect(command).resolves.toMatchObject({ ok: true });
    expect(h.doScript).toHaveBeenCalledTimes(1);
  });
});

describe("runInspect", () => {
  const done = (line: object) => `${JSON.stringify({ t: "done", ...line })}
`;

  it("runs the inspect engine in ExtendScript, strings encoded, numbers as they are, no undo arguments", async () => {
    h.bridge = done({ ok: true, data: { total: 0 } });
    const outcome = await runInspect({
      target: "/document[@id=1]//page[@id=7]",
      property: "pageItems",
      offset: 5,
      limit: 20,
    });
    expect(outcome).toEqual({ ok: true, data: { total: 0 } });
    expect(h.doScript).toHaveBeenCalledTimes(1);
    expect(h.doScript).toHaveBeenCalledWith(INSPECT_ENGINE, lang("JAVASCRIPT"), [
      BRIDGE,
      "/document[@id=1]//page[@id=7]",
      "pageItems",
      5,
      20,
    ]);
  });

  it("sends an absent target and property as empty, and encodes what doScript would damage", async () => {
    h.bridge = done({ ok: true, data: 1 });
    await runInspect({ offset: 0, limit: 50 });
    await runInspect({ target: '/x[@name="😀%"]', offset: 0, limit: 1 });
    expect(h.doScript.mock.calls[0][2]).toEqual([BRIDGE, "", "", 0, 50]);
    expect(h.doScript.mock.calls[1][2][1]).toBe('/x[@name="%uD83D%uDE00%25"]');
  });

  it("reports the engine's message, and a fallback without one (negative)", async () => {
    h.bridge = done({
      ok: false,
      error: {
        dataType: "ERROR",
        response: { name: "Error", message: "Nothing has that specifier" },
      },
    });
    await expect(runInspect({ offset: 0, limit: 1 })).resolves.toEqual({
      ok: false,
      message: "Nothing has that specifier",
    });
    h.bridge = done({ ok: false, error: {} });
    await expect(runInspect({ offset: 0, limit: 1 })).resolves.toEqual({
      ok: false,
      message: "The inspect engine failed",
    });
  });
});

describe("runRender", () => {
  const done = (line: object) => `${JSON.stringify({ t: "done", ...line })}
`;

  it("runs the render engine in ExtendScript: the path with forward slashes, the mode as a string, no undo arguments", async () => {
    h.bridge = done({ ok: true, data: { width: 1 } });
    const outcome = await runRender({
      path: "C:\\Users\\v\\AppData\\Local\\Temp\\cc3-render-1.png",
      document: "/document[@id=1]",
      page: 2,
      spread: true,
      size: 800,
    });
    expect(outcome).toEqual({ ok: true, data: { width: 1 } });
    expect(h.doScript).toHaveBeenCalledTimes(1);
    expect(h.doScript).toHaveBeenCalledWith(RENDER_ENGINE, lang("JAVASCRIPT"), [
      BRIDGE,
      "C:/Users/v/AppData/Local/Temp/cc3-render-1.png",
      "/document[@id=1]",
      2,
      "spread",
      800,
    ]);
  });

  it("sends an absent document as empty, a page as 'page', and encodes the path", async () => {
    h.bridge = done({ ok: true, data: 1 });
    await runRender({ path: "C:/Temp/ü 50%.png", page: 0, spread: false, size: 1200 });
    expect(h.doScript.mock.calls[0][2]).toEqual([
      BRIDGE,
      "C:/Temp/%FC 50%25.png",
      "",
      0,
      "page",
      1200,
    ]);
  });

  it("reports the engine's message, and a fallback without one (negative)", async () => {
    h.bridge = done({
      ok: false,
      error: { dataType: "ERROR", response: { name: "Error", message: "No document is open" } },
    });
    const req = { path: "C:/a.png", page: 0, spread: false, size: 100 };
    await expect(runRender(req)).resolves.toEqual({ ok: false, message: "No document is open" });
    h.bridge = done({ ok: false, error: {} });
    await expect(runRender(req)).resolves.toEqual({
      ok: false,
      message: "The render engine failed",
    });
  });
});

describe("the sandbox and the outline", () => {
  const done = (line: object) => `${JSON.stringify({ t: "done", ...line })}
`;

  it("a sandbox run sends the copy's id after every other argument, in both engines", async () => {
    await runScript({ init: "", code: "1" }, "extendscript", { sandboxId: 41 });
    const es = h.doScript.mock.calls[0][2] as unknown[];
    expect(es).toHaveLength(8);
    expect(es[7]).toBe(41);
    await runScript({ init: "", code: "1" }, "uxp", { sandboxId: 41 });
    const uxp = h.doScript.mock.calls[1][2] as unknown[];
    expect(uxp).toHaveLength(10);
    expect(uxp[9]).toBe(41);
  });

  it("no sandbox, or a bad id, sends nothing more (negative)", async () => {
    for (const sandboxId of [undefined, 0, -3, 1.5, Number.NaN]) {
      h.doScript.mockReset();
      await runScript({ init: "", code: "1" }, "extendscript", { sandboxId });
      expect(h.doScript.mock.calls[0][2]).toHaveLength(7);
      await runScript({ init: "", code: "1" }, "uxp", { sandboxId });
      expect(h.doScript.mock.calls[1][2]).toHaveLength(9);
    }
  });

  it("open and close run the sandbox engine in ExtendScript, paths with forward slashes, encoded", async () => {
    h.bridge = done({ ok: true, data: { copy: 1 } });
    await expect(
      runSandboxOpen({ path: "C:\\Temp\\cc3-sandbox-1.indd", document: "/document[@id=3]" }),
    ).resolves.toEqual({ ok: true, data: { copy: 1 } });
    expect(h.doScript).toHaveBeenLastCalledWith(SANDBOX_ENGINE, lang("JAVASCRIPT"), [
      BRIDGE,
      "open",
      "C:/Temp/cc3-sandbox-1.indd",
      "/document[@id=3]",
    ]);
    await runSandboxOpen({ path: "C:/Temp/a.indd" });
    expect(h.doScript.mock.calls[1][2][3]).toBe("");
    await runSandboxClose({
      path: "C:/Temp/a.indd",
      originalId: 3,
      copyId: 9,
      undoCount: 2,
      undoTop: "Caf\u00e9 50%",
      undoName: "Agent: x",
    });
    expect(h.doScript).toHaveBeenLastCalledWith(SANDBOX_ENGINE, lang("JAVASCRIPT"), [
      BRIDGE,
      "close",
      "C:/Temp/a.indd",
      3,
      9,
      2,
      "Caf%E9 50%25",
      "Agent: x",
    ]);
  });

  it("the outline engine gets the document and the limit; its failure is a message (negative)", async () => {
    h.bridge = done({ ok: true, data: { ms: 1 } });
    await expect(runOutline({ limit: 5 })).resolves.toEqual({ ok: true, data: { ms: 1 } });
    expect(h.doScript).toHaveBeenLastCalledWith(OUTLINE_ENGINE, lang("JAVASCRIPT"), [
      BRIDGE,
      "",
      5,
    ]);
    h.bridge = done({ ok: false, error: {} });
    await expect(runOutline({ document: "/document[@id=1]", limit: 1 })).resolves.toEqual({
      ok: false,
      message: "The outline engine failed",
    });
  });
});

describe("runHighlight", () => {
  const done = (line: object) => `${JSON.stringify({ t: "done", ...line })}
`;

  it("runs the highlight engine in ExtendScript with the specifier encoded, no undo arguments", async () => {
    h.bridge = done({ ok: true, data: { kind: "item" } });
    const outcome = await runHighlight("/document[@id=1]//rectangle[@id=9]");
    expect(outcome).toEqual({ ok: true, data: { kind: "item" } });
    expect(h.doScript).toHaveBeenCalledTimes(1);
    expect(h.doScript).toHaveBeenCalledWith(HIGHLIGHT_ENGINE, lang("JAVASCRIPT"), [
      BRIDGE,
      "/document[@id=1]//rectangle[@id=9]",
    ]);
  });

  it("reports the engine's message, and a fallback without one (negative)", async () => {
    h.bridge = done({
      ok: false,
      error: {
        dataType: "ERROR",
        response: { name: "Error", message: "Nothing has that specifier" },
      },
    });
    await expect(runHighlight("/document[@id=1]")).resolves.toEqual({
      ok: false,
      message: "Nothing has that specifier",
    });
    h.bridge = done({ ok: false, error: {} });
    await expect(runHighlight("/document[@id=1]")).resolves.toEqual({
      ok: false,
      message: "The highlight engine failed",
    });
  });
});

describe("Stop waiting and a bridge file per run", () => {
  const done = (n: number) =>
    `${JSON.stringify({ t: "done", ok: true, result: { dataType: "NUMBER", response: n } })}\n`;
  const native = (args: unknown[]) => String(args[0]).replace(/\//g, "\\");
  const finishes = (_s: unknown, _l: unknown, args: unknown[]) => {
    h.files.set(native(args), DONE);
  };

  beforeEach(() => {
    h.perPath = true;
  });

  it("each run writes its own file, removed once its done line is read", async () => {
    h.doScript.mockImplementation(finishes);
    await runScript({ init: "", code: "1" }, "uxp");
    await runScript({ init: "", code: "1" }, "extendscript");
    const [a, b] = h.doScript.mock.calls.map((c) => native(c[2]));
    expect(a).not.toBe(b);
    expect(h.unlink.mock.calls.map((c) => c[0])).toEqual([a, b]);
  });

  it("a run that never sends its done line is left by abandonRun, and the engine is free again", async () => {
    h.doScript.mockImplementation(() => {}); // a stalled engine: no line, ever
    const run = runScript({ init: "", code: "x" }, "uxp");
    await vi.waitFor(() => expect(h.doScript).toHaveBeenCalledTimes(1));
    expect(await runDictionary("list")).toMatchObject({ ok: false, busy: true });
    expect(abandonRun()).toBe(true);
    await expect(run).rejects.toBeInstanceOf(RunAbandonedError);
    h.doScript.mockImplementation(finishes);
    await expect(runDictionary("list")).resolves.toMatchObject({ ok: true });
  });

  it("a late done line from an abandoned run never reaches the next run", async () => {
    h.doScript.mockImplementation(() => {});
    const first = runScript({ init: "", code: "a" }, "uxp");
    await vi.waitFor(() => expect(h.doScript).toHaveBeenCalledTimes(1));
    abandonRun();
    await expect(first).rejects.toBeInstanceOf(RunAbandonedError);
    const second = runScript({ init: "", code: "b" }, "uxp");
    await vi.waitFor(() => expect(h.doScript).toHaveBeenCalledTimes(2));
    const [a, b] = h.doScript.mock.calls.map((c) => native(c[2]));
    h.files.set(a, done(1)); // the abandoned script ends now
    let settled = false;
    void second.then(
      () => (settled = true),
      () => (settled = true),
    );
    await new Promise((r) => setTimeout(r, 350));
    expect(settled).toBe(false);
    h.files.set(b, done(2));
    await expect(second).resolves.toMatchObject({ ok: true, result: { response: 2 } });
    // The abandoned run's file stays, because its script may still write to it.
    expect(h.unlink.mock.calls.map((c) => c[0])).toEqual([b]);
  });

  it("nothing in flight, or an ExtendScript run: abandonRun gives up nothing (negative)", async () => {
    expect(abandonRun()).toBe(false);
    let during: boolean | null = null;
    h.doScript.mockImplementation((s: unknown, l: unknown, args: unknown[]) => {
      during = abandonRun();
      finishes(s, l, args);
    });
    await expect(runScript({ init: "", code: "1" }, "extendscript")).resolves.toMatchObject({
      ok: true,
    });
    expect(during).toBe(false);
  });

  it("an ExtendScript run with no done line fails and arms no Stop waiting", async () => {
    h.bridge = "";
    let after: boolean | null = null;
    h.doScript.mockImplementation(() => {
      // Runs after doScript returns and before the poll settles: an ExtendScript run must not be
      // abandonable.
      queueMicrotask(() => (after = abandonRun()));
    });
    await expect(runScript({ init: "", code: "1" }, "extendscript")).rejects.toThrow(
      "without reporting a result",
    );
    expect(after).toBe(false);
  });

  it("a UXP run with no done line keeps waiting until Stop waiting (negative)", async () => {
    h.bridge = "";
    h.doScript.mockImplementation(() => {});
    const run = runScript({ init: "", code: "1" }, "uxp");
    await vi.waitFor(() => expect(h.doScript).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 150));
    expect(abandonRun()).toBe(true);
    await expect(run).rejects.toBeInstanceOf(RunAbandonedError);
  });

  it("a UXP run that has ended can no longer be abandoned (negative)", async () => {
    h.doScript.mockImplementation(finishes);
    await runScript({ init: "", code: "1" }, "uxp");
    expect(abandonRun()).toBe(false);
  });

  it("a file that cannot be removed does not fail the run (negative)", async () => {
    h.doScript.mockImplementation(finishes);
    h.unlink.mockRejectedValueOnce(new Error("busy"));
    await expect(runScript({ init: "", code: "1" }, "uxp")).resolves.toMatchObject({ ok: true });
  });
});

describe("the bridge files earlier loads left behind", () => {
  afterEach(() => {
    h.dir = [];
  });

  it("are removed once, at the load's first run; nothing else in the folder is (negative)", async () => {
    vi.resetModules();
    h.dir = [
      "cc3-bridge.txt",
      "cc3-bridge-mabc12-3.txt",
      "cc3-bridge-x.txt",
      "notes.txt",
      7,
      "cc3-bridge-k1-2.txt.bak",
    ];
    const fresh = await import("./run-script");
    await fresh.runScript({ init: "", code: "1" }, "extendscript");
    await fresh.runScript({ init: "", code: "1" }, "extendscript");
    const own = h.doScript.mock.calls.map((c) => String(c[2][0]).replace(/\//g, "\\"));
    expect(h.unlink.mock.calls.map((c) => c[0])).toEqual([
      "C:\\tmp\\cc3-bridge-mabc12-3.txt",
      ...own,
    ]);
  });

  it("a folder that cannot be listed leaves the run unharmed (negative)", async () => {
    vi.resetModules();
    h.dir = "not a list";
    const fresh = await import("./run-script");
    await expect(fresh.runScript({ init: "", code: "1" }, "extendscript")).resolves.toMatchObject({
      ok: true,
    });
  });
});
