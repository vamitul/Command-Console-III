import { describe, expect, it, vi } from "vite-plus/test";
import { executeCommand, type ExecutorDeps } from "./executor";
import type { RunScript } from "./run-script";
import { ABANDONED_MESSAGE, RunAbandonedError } from "./abandoned";
import type { ExecuteRequest } from "../../types/messages";

function mockRun(impl: RunScript): ReturnType<typeof vi.fn<RunScript>> {
  return vi.fn<RunScript>(impl);
}

function makeReq(overrides: Partial<ExecuteRequest> = {}): ExecuteRequest {
  return {
    requestId: "req-1",
    engine: "extendscript",
    code: "app.name",
    input: "app.name",
    ...overrides,
  };
}

/** Two lines of code, as a transpiled command with a one-line helper preamble has. */
const TWO_LINES = ["h;", "G();"].join("\n");

function makeDeps(overrides: Partial<ExecutorDeps> = {}): ExecutorDeps {
  return {
    run: mockRun(async () => ({ ok: true })),
    getInitScript: () => "",
    getUndoPerCommand: () => false,
    ...overrides,
  };
}

describe("executeCommand: Stop waiting", () => {
  it("an abandoned run is a failed result marked abandoned, with the logs it sent", async () => {
    const run = mockRun(async (_p, _e, opts) => {
      opts?.onLog?.({ level: "log", parts: [{ dataType: "NUMBER", response: 1 }] });
      throw new RunAbandonedError();
    });
    const result = await executeCommand(makeReq({ engine: "uxp" }), makeDeps({ run }));
    expect(result).toMatchObject({
      ok: false,
      abandoned: true,
      error: { dataType: "ERROR", response: { message: ABANDONED_MESSAGE } },
    });
    expect(result.logs).toHaveLength(1);
  });

  it("any other failure is not marked abandoned (negative)", async () => {
    const run = mockRun(async () => {
      throw new Error("bridge unreachable");
    });
    const result = await executeCommand(makeReq({ engine: "uxp" }), makeDeps({ run }));
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("abandoned");
  });
});

describe("executeCommand", () => {
  it("passes init script and code through the seam with the right engine", async () => {
    const run = mockRun(async () => ({
      ok: true,
      result: { dataType: "STRING", response: "Doc" },
    }));
    const deps = makeDeps({ run, getInitScript: () => "var doc = app.activeDocument;" });

    const result = await executeCommand(makeReq({ code: "doc.name" }), deps);

    const [payload, engine] = run.mock.calls[0];
    expect(engine).toBe("extendscript");
    expect(payload).toEqual({ init: "var doc = app.activeDocument;", code: "doc.name" });
    expect(result.ok).toBe(true);
    expect(result.result).toEqual({ dataType: "STRING", response: "Doc" });
  });

  it("routes the uxp engine through the seam", async () => {
    const run = mockRun(async () => ({ ok: true }));
    const deps = makeDeps({ run });

    await executeCommand(makeReq({ engine: "uxp", code: "app.name" }), deps);

    expect(run.mock.calls[0][1]).toBe("uxp");
  });

  it("passes the undo preference and a trimmed undo name", async () => {
    const run = mockRun(async () => ({ ok: true }));
    const deps = makeDeps({ run, getUndoPerCommand: () => true });
    const longInput = "x".repeat(60);

    await executeCommand(makeReq({ input: longInput }), deps);

    const opts = run.mock.calls[0][2];
    expect(opts?.undoPerCommand).toBe(true);
    expect(opts?.undoName).toHaveLength(38); // 37 chars + ellipsis
  });

  // A lone surrogate in an undo name becomes U+FFFD: the cut counts code points.
  it.for([
    ["an emoji astride the cut", 36],
    ["an emoji at the last kept place", 37],
  ] as const)(
    "the undo name never splits a surrogate pair: %s",
    { tags: ["regression"] },
    async ([, at], { expect }) => {
      const emoji = String.fromCodePoint(0x1f600);
      const run = mockRun(async () => ({ ok: true }));
      const input = "x".repeat(at) + emoji.repeat(10);
      await executeCommand(makeReq({ input }), makeDeps({ run, getUndoPerCommand: () => true }));
      const name = run.mock.calls[0][2]?.undoName ?? "";
      expect(Array.from(name)).toHaveLength(38);
      expect(name).toBe(Array.from(input).slice(0, 37).join("") + "…");
      expect(name).not.toMatch(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
      );
    },
  );

  it("a short first line with an emoji is the undo name as it is", async () => {
    const run = mockRun(async () => ({ ok: true }));
    const first = "tf.add() // " + String.fromCodePoint(0x1f600);
    await executeCommand(makeReq({ input: `${first}\nmore` }), makeDeps({ run }));
    expect(run.mock.calls[0][2]?.undoName).toBe(first);
  });

  it("passes the current maxDepth through the seam, read per command", async () => {
    const run = mockRun(async () => ({ ok: true }));
    let depth = 2;
    const deps = makeDeps({ run, getMaxDepth: () => depth });

    await executeCommand(makeReq(), deps);
    depth = 6;
    await executeCommand(makeReq(), deps);

    expect(run.mock.calls[0][2]?.maxDepth).toBe(2);
    expect(run.mock.calls[1][2]?.maxDepth).toBe(6);
  });

  it("passes an ES request's helper end line through the seam", async () => {
    const run = mockRun(async () => ({ ok: true }));
    await executeCommand(makeReq({ code: TWO_LINES, helperEndLine: 1 }), makeDeps({ run }));
    expect(run.mock.calls[0][2]?.helperEndLine).toBe(1);
  });

  it("sends 0 for a bad helper end line, none at all, or a UXP request", async () => {
    const run = mockRun(async () => ({ ok: true }));
    const deps = makeDeps({ run });
    await executeCommand(makeReq({ code: TWO_LINES }), deps);
    await executeCommand(makeReq({ code: TWO_LINES, helperEndLine: 3 }), deps);
    await executeCommand(makeReq({ code: TWO_LINES, helperEndLine: 1.5 }), deps);
    await executeCommand(makeReq({ engine: "uxp", code: TWO_LINES, helperEndLine: 1 }), deps);
    expect(run.mock.calls.map((c) => c[2]?.helperEndLine)).toEqual([0, 0, 0, 0]);
  });

  it("leaves maxDepth to runScript's default when the deps have none", async () => {
    const run = mockRun(async () => ({ ok: true }));
    await executeCommand(makeReq(), makeDeps({ run }));
    expect(run.mock.calls[0][2]?.maxDepth).toBeUndefined();
  });

  it("passes the reset-session flag through the seam (:reset meta-command)", async () => {
    const run = mockRun(async () => ({ ok: true }));
    const deps = makeDeps({ run });

    await executeCommand(makeReq({ resetSession: true }), deps);
    await executeCommand(makeReq(), deps);

    expect(run.mock.calls[0][2]?.resetSession).toBe(true);
    expect(run.mock.calls[1][2]?.resetSession).toBe(false);
  });

  it("accumulates streamed logs into the result and forwards them live", async () => {
    const log1 = { level: "log" as const, parts: [] };
    const log2 = { level: "warn" as const, parts: [] };
    const run = mockRun(async (_payload, _engine, opts) => {
      opts?.onLog?.(log1);
      opts?.onLog?.(log2);
      return { ok: true };
    });
    const onLog = vi.fn();
    const deps = makeDeps({ run, onLog });

    const result = await executeCommand(makeReq(), deps);

    expect(result.logs).toEqual([log1, log2]);
    expect(onLog).toHaveBeenCalledTimes(2);
    expect(onLog).toHaveBeenNthCalledWith(1, "req-1", log1);
    expect(onLog).toHaveBeenNthCalledWith(2, "req-1", log2);
  });

  it("folds envelope errors through untouched", async () => {
    const error = {
      dataType: "ERROR" as const,
      response: { name: "ReferenceError", message: "doc is not defined", line: 1 },
    };
    const deps = makeDeps({ run: mockRun(async () => ({ ok: false, error })) });

    const result = await executeCommand(makeReq(), deps);

    expect(result.ok).toBe(false);
    expect(result.error).toEqual(error);
  });

  it("a result carries the typed input's access path, read from input, not code", async () => {
    const enumResult = { dataType: "ENUM" as const, response: "PageSideOptions.LEFT_HAND" };
    const deps = makeDeps({ run: mockRun(async () => ({ ok: true, result: enumResult })) });

    const result = await executeCommand(
      makeReq({ input: "app.activeWindow.activePage.side", code: "transpiled();" }),
      deps,
    );

    expect(result.path).toEqual({
      root: "app",
      steps: [
        { kind: "prop", name: "activeWindow" },
        { kind: "prop", name: "activePage" },
        { kind: "prop", name: "side" },
      ],
    });
  });

  it("no path for input without one, nor for a failed command", async () => {
    const ok = makeDeps({ run: mockRun(async () => ({ ok: true })) });
    expect(await executeCommand(makeReq({ input: "42" }), ok)).not.toHaveProperty("path");
    const error = { dataType: "ERROR" as const, response: { name: "Error", message: "x" } };
    const failed = makeDeps({ run: mockRun(async () => ({ ok: false, error })) });
    expect(await executeCommand(makeReq({ input: "a.b" }), failed)).not.toHaveProperty("path");
  });

  it("returns an error result when the transport throws (last-resort guard)", async () => {
    const log = { level: "log" as const, parts: [] };
    const deps = makeDeps({
      run: mockRun(async (_payload, _engine, opts) => {
        opts?.onLog?.(log);
        throw new Error("doScript failed");
      }),
    });

    const result = await executeCommand(makeReq(), deps);

    expect(result.ok).toBe(false);
    expect(result.error?.dataType).toBe("ERROR");
    const response = result.error?.response as { message: string } | undefined;
    expect(response?.message).toBe("doScript failed");
    expect(result.logs).toEqual([log]);
  });

  describe("toasts from the done line", () => {
    const runWith = (toasts: unknown) =>
      executeCommand(
        makeReq({ engine: "uxp" }),
        makeDeps({ run: mockRun(async () => ({ ok: true, toasts })) }),
      );

    it("copies a known toast id into the result", async () => {
      expect((await runWith(["uxp-returned-promise"])).toasts).toEqual(["uxp-returned-promise"]);
    });

    it("keeps known ids only, each once", async () => {
      const result = await runWith(["nope", "uxp-returned-promise", 3, "uxp-returned-promise"]);
      expect(result.toasts).toEqual(["uxp-returned-promise"]);
    });

    it.for([
      ["absent", undefined],
      ["empty", []],
      ["not an array", "uxp-returned-promise"],
      ["only unknown ids", ["nope"]],
    ] as const)("%s: no toasts key (negative)", async ([, toasts]) => {
      expect(await runWith(toasts)).not.toHaveProperty("toasts");
    });
  });
});

describe("an agent's run", () => {
  const agent = { kind: "agent", client: "claude-code" } as const;

  it("is one undo step whatever the preference, its name prefixed Agent:", async () => {
    const run = mockRun(async () => ({ ok: true }));
    await executeCommand(
      makeReq({ input: "app.documents.add()\nmore", origin: agent }),
      makeDeps({ run, getUndoPerCommand: () => false }),
    );
    expect(run.mock.calls[0][2]).toMatchObject({
      undoPerCommand: true,
      undoName: "Agent: app.documents.add()",
    });
  });

  it("keeps the 40-code-point cap with the prefix", async () => {
    const run = mockRun(async () => ({ ok: true }));
    await executeCommand(makeReq({ input: "x".repeat(60), origin: agent }), makeDeps({ run }));
    const name = run.mock.calls[0][2]?.undoName ?? "";
    expect(name.startsWith("Agent: x")).toBe(true);
    expect(Array.from(name)).toHaveLength(38);
  });

  it("a leading comment names the step: the guide's undo-name trick", async () => {
    const run = mockRun(async () => ({ ok: true }));
    await executeCommand(
      makeReq({ input: "// Style the headings\nconst doc = app.activeDocument;", origin: agent }),
      makeDeps({ run }),
    );
    expect(run.mock.calls[0][2]?.undoName).toBe("Agent: // Style the headings");
  });

  it("an empty first line is still named", async () => {
    const run = mockRun(async () => ({ ok: true }));
    await executeCommand(makeReq({ input: "", origin: agent }), makeDeps({ run }));
    expect(run.mock.calls[0][2]?.undoName).toBe("Agent:");
  });

  it("the user's run keeps the preference and an unprefixed name (negative)", async () => {
    const run = mockRun(async () => ({ ok: true }));
    await executeCommand(
      makeReq({ input: "app.name" }),
      makeDeps({ run, getUndoPerCommand: () => false }),
    );
    expect(run.mock.calls[0][2]).toMatchObject({ undoPerCommand: false, undoName: "app.name" });
  });
});

describe("executeCommand: a sandbox run", () => {
  const sandbox = { path: "C:/Temp/cc3-sandbox-1.indd" };
  const origin = { kind: "agent" as const, client: "claude-code" };
  const opened = {
    document: { name: "A.indd", specifier: "/document[@id=1]", id: 1, modified: false },
    copy: { id: 9, name: "cc3-sandbox-1.indd" },
    undo: { count: 0, top: "" },
  };
  const closed = {
    original: { changed: false, undone: false, closed: false, modified: false },
    copyClosed: true,
    deleted: true,
  };
  const engines = () => ({
    open: vi.fn().mockResolvedValue({ ok: true, data: opened }),
    render: vi.fn(),
    close: vi.fn().mockResolvedValue({ ok: true, data: closed }),
  });

  it("runs the code with the copy's id, one agent undo step, and reports the sandbox", async () => {
    const run = mockRun(async () => ({ ok: true, result: { dataType: "NUMBER", response: 1 } }));
    const sb = engines();
    const result = await executeCommand(
      makeReq({ engine: "uxp", input: "sandboxDocument.label", origin, sandbox }),
      makeDeps({ run, sandbox: sb }),
    );
    expect(run.mock.calls[0][2]).toMatchObject({
      sandboxId: 9,
      undoPerCommand: true,
      undoName: "Agent: sandboxDocument.label",
    });
    expect(sb.close.mock.calls[0][0]).toMatchObject({
      undoName: "Agent: sandboxDocument.label",
      copyId: 9,
    });
    expect(result).toMatchObject({ ok: true, sandbox: { cleanedUp: true } });
  });

  it("an ordinary run sends no copy id (negative)", async () => {
    const run = mockRun(async () => ({ ok: true }));
    await executeCommand(makeReq({ origin }), makeDeps({ run, sandbox: engines() }));
    expect(run.mock.calls[0][2]).not.toHaveProperty("sandboxId");
  });

  it("refuses a sandbox without an agent origin, or with no sandbox engines (negative)", async () => {
    const run = mockRun(async () => ({ ok: true }));
    const sb = engines();
    const user = await executeCommand(makeReq({ sandbox }), makeDeps({ run, sandbox: sb }));
    const bare = await executeCommand(makeReq({ sandbox, origin }), makeDeps({ run }));
    for (const r of [user, bare]) {
      expect(r.ok).toBe(false);
      expect(r.error?.response).toMatchObject({ message: "This panel cannot run in a sandbox" });
    }
    expect(run).not.toHaveBeenCalled();
    expect(sb.open).not.toHaveBeenCalled();
  });
});

describe("executeCommand: a failed agent run's documentChanged", () => {
  const agent = { origin: { kind: "agent" as const, client: "t" } };
  const error = { dataType: "ERROR" as const, response: { name: "Error", message: "boom" } };
  const failing = () => mockRun(async () => ({ ok: false, error }));
  const states = (...s: (string | null)[]) => vi.fn<() => string | null>(() => s.shift() ?? null);

  it("is true when the documents' state changed during the run", async () => {
    const documentState = states("a", "b");
    const r = await executeCommand(makeReq(agent), makeDeps({ run: failing(), documentState }));
    expect(r).toMatchObject({ ok: false, documentChanged: true });
    expect(documentState).toHaveBeenCalledTimes(2);
  });

  it("is false when nothing changed (negative)", async () => {
    const r = await executeCommand(
      makeReq(agent),
      makeDeps({ run: failing(), documentState: states("a", "a") }),
    );
    expect(r).toMatchObject({ ok: false, documentChanged: false });
  });

  it("is absent when either state could not be read (negative)", async () => {
    for (const s of [states(null, "a"), states("a", null)]) {
      const r = await executeCommand(
        makeReq(agent),
        makeDeps({ run: failing(), documentState: s }),
      );
      expect(r.ok).toBe(false);
      expect("documentChanged" in r).toBe(false);
    }
  });

  it("is absent for a run that succeeded and for the user's own run, which is not read (negative)", async () => {
    const okRun = await executeCommand(
      makeReq(agent),
      makeDeps({ documentState: states("a", "b") }),
    );
    expect("documentChanged" in okRun).toBe(false);
    const mine = states("a", "b");
    const user = await executeCommand(makeReq(), makeDeps({ run: failing(), documentState: mine }));
    expect("documentChanged" in user).toBe(false);
    expect(mine).not.toHaveBeenCalled();
  });

  it("is absent when the transport itself failed (negative)", async () => {
    const run = mockRun(async () => {
      throw new Error("doScript threw");
    });
    const r = await executeCommand(
      makeReq(agent),
      makeDeps({ run, documentState: states("a", "b") }),
    );
    expect(r.ok).toBe(false);
    expect("documentChanged" in r).toBe(false);
  });
});
