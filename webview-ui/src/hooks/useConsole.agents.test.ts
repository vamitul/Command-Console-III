import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, renderHook } from "@testing-library/react";
import type { AgentCall } from "../agents/link";
import type { ExecuteResult } from "../../../types/messages";

const h = vi.hoisted(() => {
  const receivers = new Map<string, (p: unknown) => void>();
  const sent: { action: string; payload: unknown }[] = [];
  const links = {
    deps: null as null | {
      onCall(c: unknown): void;
      onDrop(id: string): void;
      onStatus(s: unknown): void;
    },
    alive: new Set<string>(),
    started: [] as string[],
    replies: [] as { callId: string; value: unknown }[],
    fails: [] as { callId: string; code: string; message: string }[],
    updates: [] as unknown[],
    /** What the fake saw, in order: "fail:<id>" and "update". */
    order: [] as string[],
  };
  /** An action whose next send throws (review r-mvagw1i2). */
  const throwOn = { action: null as string | null };
  return { receivers, sent, links, throwOn };
});

vi.mock("../utils/bridge", () => ({
  bridge: {
    registerReceiver: (action: string, fn: (p: unknown) => void) => h.receivers.set(action, fn),
    unregisterReceiver: (action: string) => h.receivers.delete(action),
    sendToClient: (action: string, payload: unknown) => {
      if (h.throwOn.action === action) {
        h.throwOn.action = null;
        throw new Error("bridge down");
      }
      h.sent.push({ action, payload });
    },
  },
}));
vi.mock("../agents/link", () => ({
  AgentLinks: class {
    constructor(deps: typeof h.links.deps) {
      h.links.deps = deps;
    }
    update(list: unknown) {
      h.links.order.push("update");
      h.links.updates.push(list);
    }
    alive(id: string) {
      return h.links.alive.has(id);
    }
    started(id: string) {
      h.links.started.push(id);
    }
    reply(callId: string, value: unknown) {
      h.links.alive.delete(callId);
      h.links.replies.push({ callId, value });
    }
    fail(callId: string, code: string, message: string) {
      h.links.order.push(`fail:${callId}`);
      h.links.alive.delete(callId);
      h.links.fails.push({ callId, code, message });
    }
    dispose() {}
  },
}));
vi.mock("../utils/es-transpile", () => ({
  preloadTranspiler: () => {},
  transpileForExtendScript: async (src: string) => {
    // A Babel chunk that will not load: the transpile rejects.
    if (src.includes("@@reject")) throw new Error("chunk failed to load");
    return src.includes("(((")
      ? { ok: false, error: { name: "SyntaxError", message: "Unexpected token", line: 1 } }
      : { ok: true, code: `/*babel*/${src}` };
  },
}));

const { useConsole } = await import("./useConsole");
const { SETTLE_MS } = await import("../agents/wait");
const { notifySelection } = await import("../agents/selection");

const settings = {
  engine: "uxp",
  fontSize: 14,
  initScripts: { uxp: "", extendscript: "" },
  undoPerCommand: false,
  transpileBypass: false,
};

function deliver(action: string, payload: unknown) {
  act(() => h.receivers.get(action)!(payload));
}

function setup(
  allowAgents = true,
  lookup?: NonNullable<Parameters<typeof useConsole>[0]>["lookup"],
) {
  const hook = renderHook(() => useConsole({ lookup }));
  deliver("STATE_RESTORED", {
    entries: [],
    inputHistory: [],
    settings: { ...settings, allowAgents },
  });
  return hook;
}

let n = 0;
function agentCall(over: Partial<AgentCall> = {}): AgentCall {
  const callId = `call-${++n}`;
  h.links.alive.add(callId);
  return {
    callId,
    tool: "run_script",
    engine: "uxp",
    code: "app.name",
    deadline: Date.now() + 60_000,
    client: "claude-code",
    ...over,
  } as AgentCall;
}

const call = (c: AgentCall) => act(() => h.links.deps!.onCall(c));
const executes = () =>
  h.sent
    .filter((m) => m.action === "EXECUTE")
    .map((m) => m.payload as { requestId: string; engine: string; code: string; origin?: unknown });
const result = (requestId: string, over: Partial<ExecuteResult> = {}): ExecuteResult => ({
  requestId,
  engine: "uxp",
  ok: true,
  result: { dataType: "STRING", response: "Adobe InDesign" },
  logs: [],
  durationMs: 3,
  ...over,
});

beforeEach(() => {
  h.receivers.clear();
  h.sent.length = 0;
  h.links.alive.clear();
  h.links.started.length = 0;
  h.links.replies.length = 0;
  h.links.fails.length = 0;
  h.links.updates.length = 0;
  h.links.order.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("an agent's run_script", () => {
  it("runs at once in its engine, marked as the agent's, and its envelope goes back", async () => {
    const { result: hook } = setup();
    const c = agentCall({ engine: "uxp", code: "app.name" });
    call(c);
    expect(h.links.started).toEqual([c.callId]);
    const [ex] = executes();
    expect(ex).toMatchObject({
      engine: "uxp",
      code: "app.name",
      origin: { kind: "agent", client: "claude-code" },
    });
    expect(hook.current.entries.at(-1)).toMatchObject({
      input: "app.name",
      origin: { kind: "agent", client: "claude-code" },
    });
    expect(hook.current.running).toBe(true);
    deliver("EXEC_RESULT", result(ex!.requestId));
    expect(h.links.replies).toEqual([
      {
        callId: c.callId,
        value: {
          ok: true,
          value: { dataType: "STRING", response: "Adobe InDesign" },
          logs: [],
          durationMs: 3,
        },
      },
    ]);
    expect(hook.current.running).toBe(false);
  });

  it("an error result goes back as ok false with the error envelope", () => {
    setup();
    const c = agentCall();
    call(c);
    const error = { dataType: "ERROR", response: { name: "Error", message: "boom" } } as const;
    deliver(
      "EXEC_RESULT",
      result(executes()[0]!.requestId, { ok: false, result: undefined, error }),
    );
    expect(h.links.replies[0]!.value).toEqual({ ok: false, error, logs: [], durationMs: 3 });
  });

  it("never touches the input history, and a meta-command is just code", () => {
    const { result: hook } = setup();
    call(agentCall({ code: ":cls all" }));
    expect(executes()[0]).toMatchObject({ code: ":cls all" });
    expect(h.sent.some((m) => m.action === "CLEAR_DISPLAY")).toBe(false);
    expect(hook.current.historyPrev()).toBeNull();
  });

  it("ExtendScript goes through Babel; a transpile error is the reply and frees the gate", async () => {
    setup();
    const c = agentCall({ engine: "extendscript", code: "(((" });
    const next = agentCall({ engine: "uxp", code: "1" });
    await act(async () => {
      h.links.deps!.onCall(c);
      h.links.deps!.onCall(next);
    });
    expect(h.links.replies[0]).toMatchObject({
      callId: c.callId,
      value: { ok: false, error: { dataType: "ERROR" }, babel: true },
    });
    expect(executes()).toHaveLength(1);
    expect(executes()[0]).toMatchObject({ engine: "uxp", code: "1" });

    const es = agentCall({ engine: "extendscript", code: "app.name" });
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(h.links.replies[1]!.value).not.toHaveProperty("babel");
    await act(async () => h.links.deps!.onCall(es));
    expect(executes().at(-1)).toMatchObject({ code: "/*babel*/app.name" });
    deliver("EXEC_RESULT", result(executes().at(-1)!.requestId, { engine: "extendscript" }));
    expect(h.links.replies[2]).toMatchObject({ callId: es.callId, value: { babel: true } });
  });

  it("an ExtendScript run with Babel bypassed says so: babel false", () => {
    renderHook(() => useConsole());
    deliver("STATE_RESTORED", {
      entries: [],
      inputHistory: [],
      settings: { ...settings, allowAgents: true, transpileBypass: true },
    });
    const es = agentCall({ engine: "extendscript", code: "app.name" });
    call(es);
    expect(executes()[0]).toMatchObject({ code: "app.name" });
    deliver("EXEC_RESULT", result(executes()[0]!.requestId, { engine: "extendscript" }));
    expect(h.links.replies[0]).toMatchObject({
      callId: es.callId,
      value: { ok: true, babel: false },
    });
  });
});

describe("one gate", () => {
  it("Stop waiting: the host is asked, and the abandoned result frees the queue", () => {
    const { result: hook } = setup();
    const [a, b] = [agentCall({ code: "a" }), agentCall({ code: "b" })];
    act(() => {
      h.links.deps!.onCall(a);
      h.links.deps!.onCall(b);
    });
    const id = executes()[0]!.requestId;
    act(() => hook.current.stopWaiting(id));
    expect(h.sent.filter((m) => m.action === "STOP_WAITING")).toEqual([
      { action: "STOP_WAITING", payload: { requestId: id } },
    ]);
    // Nothing changes until the host answers: the run may still end on its own.
    expect(executes().map((e) => e.code)).toEqual(["a"]);
    const error = { dataType: "ERROR", response: { name: "Error", message: "Stopped" } } as const;
    deliver("EXEC_RESULT", result(id, { ok: false, result: undefined, error, abandoned: true }));
    expect(h.links.replies[0]!.value).toMatchObject({ ok: false, error, abandoned: true });
    expect(executes().map((e) => e.code)).toEqual(["a", "b"]);
  });

  it("a failed run's documentChanged reaches the agent, true or false", () => {
    setup();
    const error = { dataType: "ERROR", response: { name: "Error", message: "boom" } } as const;
    for (const changed of [true, false]) {
      call(agentCall({ code: String(changed) }));
      const id = executes().at(-1)!.requestId;
      deliver(
        "EXEC_RESULT",
        result(id, { ok: false, result: undefined, error, documentChanged: changed }),
      );
      expect(h.links.replies.at(-1)!.value).toMatchObject({ ok: false, documentChanged: changed });
    }
    // A result without it (negative): none in the answer.
    call(agentCall({ code: "plain" }));
    deliver(
      "EXEC_RESULT",
      result(executes().at(-1)!.requestId, { ok: false, result: undefined, error }),
    );
    expect(h.links.replies.at(-1)!.value).not.toHaveProperty("documentChanged");
  });

  it("two calls in one tick run one after the other", () => {
    setup();
    const [a, b] = [agentCall({ code: "a" }), agentCall({ code: "b" })];
    act(() => {
      h.links.deps!.onCall(a);
      h.links.deps!.onCall(b);
    });
    expect(executes().map((e) => e.code)).toEqual(["a"]);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(executes().map((e) => e.code)).toEqual(["a", "b"]);
  });

  it("the user's Enter while an agent runs is blocked", () => {
    const { result: hook } = setup();
    call(agentCall());
    act(() => hook.current.execute("1+1"));
    expect(executes()).toHaveLength(1);
  });

  it("the user's Enter and an agent call in the same tick never both start", () => {
    const { result: hook } = setup();
    const c = agentCall({ code: "agent" });
    act(() => {
      hook.current.execute("user");
      h.links.deps!.onCall(c);
    });
    expect(executes().map((e) => e.code)).toEqual(["user"]);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(executes().map((e) => e.code)).toEqual(["user", "agent"]);
  });

  it("get_context waits for a run, and the next call waits for it", () => {
    setup();
    const run = agentCall({ code: "run" });
    const ctx = agentCall({ tool: "get_context" } as Partial<AgentCall>);
    const after = agentCall({ code: "after" });
    act(() => {
      h.links.deps!.onCall(run);
      h.links.deps!.onCall(ctx);
      h.links.deps!.onCall(after);
    });
    expect(h.sent.some((m) => m.action === "AGENT_CALL")).toBe(false);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(h.sent.filter((m) => m.action === "AGENT_CALL")).toEqual([
      { action: "AGENT_CALL", payload: { callId: ctx.callId, tool: "get_context", args: {} } },
    ]);
    expect(executes()).toHaveLength(1);
    deliver("AGENT_ANSWER", { callId: ctx.callId, value: { documents: [] } });
    expect(h.links.replies.at(-1)).toEqual({ callId: ctx.callId, value: { documents: [] } });
    expect(executes().map((e) => e.code)).toEqual(["run", "after"]);
  });

  it("a host error for get_context is a FAILED reply; a stray answer is ignored", () => {
    setup();
    const ctx = agentCall({ tool: "get_context" } as Partial<AgentCall>);
    call(ctx);
    deliver("AGENT_ANSWER", { callId: "someone-else", value: {} });
    expect(h.links.replies).toEqual([]);
    deliver("AGENT_ANSWER", { callId: ctx.callId, error: "Agents are not allowed" });
    expect(h.links.fails).toEqual([
      { callId: ctx.callId, code: "FAILED", message: "Agents are not allowed" },
    ]);
  });
});

describe("get_history", () => {
  const restored = {
    requestId: "old",
    engine: "extendscript",
    input: "app.name",
    timestamp: 1,
    result: {
      requestId: "old",
      engine: "extendscript",
      ok: false,
      error: { dataType: "ERROR", response: { name: "Error", message: "nope" } },
      logs: [],
      durationMs: 2,
    },
  };

  it("is answered at once from the entries, restored ones and a run still going included", () => {
    renderHook(() => useConsole());
    deliver("STATE_RESTORED", {
      entries: [restored],
      inputHistory: [],
      settings: { ...settings, allowAgents: true },
    });
    const run = agentCall({ code: "going" });
    const hist = agentCall({ tool: "get_history", args: {} } as Partial<AgentCall>);
    call(run);
    call(hist);
    expect(h.links.started).toContain(hist.callId);
    const answer = h.links.replies.find((r) => r.callId === hist.callId)!.value as {
      total: number;
      entries: { code: string; status: string; by: string }[];
    };
    expect(answer.total).toBe(2);
    expect(answer.entries).toMatchObject([
      { code: "going", status: "running", by: "agent: claude-code" },
      { code: "app.name", status: "error", by: "user" },
    ]);
    expect(executes().map((e) => e.code)).toEqual(["going"]);
  });

  it("sees a run's result at once: a call right after the answer, before React renders", () => {
    setup();
    const run = agentCall({ code: "throw 1" });
    call(run);
    const hist = agentCall({ tool: "get_history", args: {} } as Partial<AgentCall>);
    const requestId = executes()[0]!.requestId;
    // One act: the result's state update has not rendered when the agent's next call arrives.
    act(() => {
      h.receivers.get("EXEC_RESULT")!(
        result(requestId, {
          ok: false,
          result: undefined,
          error: { dataType: "ERROR", response: { name: "Error", message: "1" } },
        }),
      );
      h.links.deps!.onCall(hist);
    });
    const answer = h.links.replies.find((r) => r.callId === hist.callId)!.value as {
      entries: { code: string; status: string }[];
    };
    expect(answer.entries[0]).toMatchObject({ code: "throw 1", status: "error" });
  });

  it("is refused while Allow agents is off (negative)", () => {
    setup(false);
    const hist = agentCall({ tool: "get_history", args: {} } as Partial<AgentCall>);
    call(hist);
    expect(h.links.replies).toEqual([]);
    expect(h.links.fails).toMatchObject([{ callId: hist.callId, code: "NOT_ALLOWED" }]);
  });
});

describe("lookup_api and inspect", () => {
  it("lookup_api is answered at once, even while a run holds the gate, and runs nothing", () => {
    const lookup = vi.fn(() => ({ ok: true as const, text: "class TextFrame" }));
    setup(true, lookup);
    const run = agentCall({ code: "run" });
    const look = agentCall({
      tool: "lookup_api",
      args: { query: "TextFrame", limit: 3 },
    } as Partial<AgentCall>);
    act(() => {
      h.links.deps!.onCall(run);
      h.links.deps!.onCall(look);
    });
    expect(lookup).toHaveBeenCalledWith({ query: "TextFrame", limit: 3 });
    expect(h.links.started).toContain(look.callId);
    expect(h.links.replies).toEqual([{ callId: look.callId, value: { text: "class TextFrame" } }]);
    expect(executes().map((e) => e.code)).toEqual(["run"]);
  });

  it("lookup_api's refusal is a FAILED reply; without a lookup, it says so (negative)", () => {
    setup(true, () => ({ ok: false, message: "generating" }));
    const look = agentCall({ tool: "lookup_api", args: { query: "x" } } as Partial<AgentCall>);
    call(look);
    expect(h.links.fails).toEqual([{ callId: look.callId, code: "FAILED", message: "generating" }]);
  });

  it("lookup_api is refused while Allow agents is off (negative)", () => {
    const lookup = vi.fn();
    setup(false, lookup);
    const look = agentCall({ tool: "lookup_api", args: { query: "x" } } as Partial<AgentCall>);
    call(look);
    expect(lookup).not.toHaveBeenCalled();
    expect(h.links.fails).toMatchObject([{ callId: look.callId, code: "NOT_ALLOWED" }]);
  });

  it("inspect waits for a run, goes to the host with its arguments, and holds the gate until answered", () => {
    setup();
    const run = agentCall({ code: "run" });
    const insp = agentCall({
      tool: "inspect",
      args: { target: "/document[@id=1]", offset: 2 },
    } as Partial<AgentCall>);
    const after = agentCall({ code: "after" });
    act(() => {
      h.links.deps!.onCall(run);
      h.links.deps!.onCall(insp);
      h.links.deps!.onCall(after);
    });
    expect(h.sent.some((m) => m.action === "AGENT_CALL")).toBe(false);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(h.sent.filter((m) => m.action === "AGENT_CALL")).toEqual([
      {
        action: "AGENT_CALL",
        payload: {
          callId: insp.callId,
          tool: "inspect",
          args: { target: "/document[@id=1]", offset: 2 },
        },
      },
    ]);
    expect(executes()).toHaveLength(1);
    deliver("AGENT_ANSWER", { callId: "someone-else", value: {} });
    expect(executes()).toHaveLength(1);
    deliver("AGENT_ANSWER", { callId: insp.callId, value: { total: 0 } });
    expect(h.links.replies.at(-1)).toEqual({ callId: insp.callId, value: { total: 0 } });
    expect(executes().map((e) => e.code)).toEqual(["run", "after"]);
  });

  it("a host error for inspect is a FAILED reply, and the queue goes on (negative)", () => {
    setup();
    const insp = agentCall({ tool: "inspect", args: {} } as Partial<AgentCall>);
    const after = agentCall({ code: "after" });
    act(() => {
      h.links.deps!.onCall(insp);
      h.links.deps!.onCall(after);
    });
    deliver("AGENT_ANSWER", { callId: insp.callId, error: "Nothing has that specifier" });
    expect(h.links.fails).toEqual([
      { callId: insp.callId, code: "FAILED", message: "Nothing has that specifier" },
    ]);
    expect(executes().map((e) => e.code)).toEqual(["after"]);
  });
});

describe("render", () => {
  it("waits for a run, goes to the host with its arguments, and holds the gate until answered", () => {
    setup();
    const run = agentCall({ code: "run" });
    const rend = agentCall({
      tool: "render",
      args: { path: "C:/Temp/r.png", page: 2, size: 800 },
    } as Partial<AgentCall>);
    const after = agentCall({ code: "after" });
    act(() => {
      h.links.deps!.onCall(run);
      h.links.deps!.onCall(rend);
      h.links.deps!.onCall(after);
    });
    expect(h.sent.some((m) => m.action === "AGENT_CALL")).toBe(false);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(h.sent.filter((m) => m.action === "AGENT_CALL")).toEqual([
      {
        action: "AGENT_CALL",
        payload: {
          callId: rend.callId,
          tool: "render",
          args: { path: "C:/Temp/r.png", page: 2, size: 800 },
        },
      },
    ]);
    expect(h.links.started).toContain(rend.callId);
    deliver("AGENT_ANSWER", { callId: "someone-else", value: {} });
    expect(executes()).toHaveLength(1);
    deliver("AGENT_ANSWER", { callId: rend.callId, value: { width: 612 } });
    expect(h.links.replies.at(-1)).toEqual({ callId: rend.callId, value: { width: 612 } });
    expect(executes().map((e) => e.code)).toEqual(["run", "after"]);
  });

  it("a host error is a FAILED reply, and the queue goes on (negative)", () => {
    setup();
    const rend = agentCall({ tool: "render", args: { path: "C:/r.png" } } as Partial<AgentCall>);
    const after = agentCall({ code: "after" });
    act(() => {
      h.links.deps!.onCall(rend);
      h.links.deps!.onCall(after);
    });
    deliver("AGENT_ANSWER", { callId: rend.callId, error: "No document is open" });
    expect(h.links.fails).toEqual([
      { callId: rend.callId, code: "FAILED", message: "No document is open" },
    ]);
    expect(executes().map((e) => e.code)).toEqual(["after"]);
  });

  it("is refused while Allow agents is off, and asks nothing (negative)", () => {
    setup(false);
    const rend = agentCall({ tool: "render", args: { path: "C:/r.png" } } as Partial<AgentCall>);
    call(rend);
    expect(h.sent.some((m) => m.action === "AGENT_CALL")).toBe(false);
    expect(h.links.fails).toMatchObject([{ callId: rend.callId, code: "NOT_ALLOWED" }]);
  });
});

describe("outline", () => {
  it("waits for a run, goes to the host with its arguments, and holds the gate until answered", () => {
    setup();
    const run = agentCall({ code: "run" });
    const out = agentCall({ tool: "outline", args: { limit: 3 } } as Partial<AgentCall>);
    const after = agentCall({ code: "after" });
    act(() => {
      h.links.deps!.onCall(run);
      h.links.deps!.onCall(out);
      h.links.deps!.onCall(after);
    });
    expect(h.sent.some((m) => m.action === "AGENT_CALL")).toBe(false);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(h.sent.filter((m) => m.action === "AGENT_CALL")).toEqual([
      {
        action: "AGENT_CALL",
        payload: { callId: out.callId, tool: "outline", args: { limit: 3 } },
      },
    ]);
    expect(h.links.started).toContain(out.callId);
    deliver("AGENT_ANSWER", { callId: "someone-else", value: {} });
    expect(executes()).toHaveLength(1);
    deliver("AGENT_ANSWER", { callId: out.callId, value: { ms: 4 } });
    expect(h.links.replies.at(-1)).toEqual({ callId: out.callId, value: { ms: 4 } });
    expect(executes().map((e) => e.code)).toEqual(["run", "after"]);
  });

  it("a host error is a FAILED reply, and the queue goes on (negative)", () => {
    setup();
    const out = agentCall({ tool: "outline", args: {} } as Partial<AgentCall>);
    const after = agentCall({ code: "after" });
    act(() => {
      h.links.deps!.onCall(out);
      h.links.deps!.onCall(after);
    });
    deliver("AGENT_ANSWER", { callId: out.callId, error: "No document is open" });
    expect(h.links.fails).toEqual([
      { callId: out.callId, code: "FAILED", message: "No document is open" },
    ]);
    expect(executes().map((e) => e.code)).toEqual(["after"]);
  });

  it("is refused while Allow agents is off, and asks nothing (negative)", () => {
    setup(false);
    const out = agentCall({ tool: "outline", args: {} } as Partial<AgentCall>);
    call(out);
    expect(h.sent.some((m) => m.action === "AGENT_CALL")).toBe(false);
    expect(h.links.fails).toMatchObject([{ callId: out.callId, code: "NOT_ALLOWED" }]);
  });
});

describe("a sandbox run", () => {
  const sandbox = { path: "C:/Temp/cc3-sandbox-1.indd" };

  it("goes to the host with its sandbox, shows as a sandbox run, and answers with the report", () => {
    setup();
    const run = agentCall({ engine: "uxp", code: "sandboxDocument.name", sandbox });
    call(run);
    const sent = executes()[0]!;
    expect(sent).toMatchObject({
      sandbox,
      origin: { kind: "agent", client: run.client, sandbox: true },
    });
    const report = { document: { name: "A", specifier: null }, cleanedUp: true };
    deliver("EXEC_RESULT", { ...result(sent.requestId), sandbox: report });
    expect(h.links.replies.at(-1)).toMatchObject({
      callId: run.callId,
      value: { ok: true, sandbox: report },
    });
  });

  it("an ordinary run sends no sandbox and is no sandbox run (negative)", () => {
    setup();
    call(agentCall({ engine: "uxp", code: "1" }));
    const sent = executes()[0]!;
    expect(sent).not.toHaveProperty("sandbox");
    expect(sent.origin).not.toHaveProperty("sandbox");
  });
});

describe("a failure never leaves a call unanswered or the gate held (review r-mvagw1i2)", () => {
  it("a lookup that throws is a FAILED reply", () => {
    setup(true, () => {
      throw new Error("bad dictionary");
    });
    const look = agentCall({ tool: "lookup_api", args: { query: "x" } } as Partial<AgentCall>);
    call(look);
    expect(h.links.fails).toEqual([
      { callId: look.callId, code: "FAILED", message: "The lookup failed: bad dictionary" },
    ]);
  });

  it.for(["inspect", "get_context", "render"])(
    "an AGENT_CALL for %s that cannot be sent fails, and the next call runs",
    (tool) => {
      setup();
      h.throwOn.action = "AGENT_CALL";
      const args = tool === "render" ? { path: "C:/r.png" } : {};
      const first = agentCall({ tool, args } as Partial<AgentCall>);
      const after = agentCall({ code: "after" });
      act(() => {
        h.links.deps!.onCall(first);
        h.links.deps!.onCall(after);
      });
      expect(h.links.fails).toEqual([
        {
          callId: first.callId,
          code: "FAILED",
          message: "The panel could not ask InDesign: Error: bridge down",
        },
      ]);
      expect(executes().map((e) => e.code)).toEqual(["after"]);
    },
  );
});

describe("what never starts", () => {
  it("Allow agents off: refused NOT_ALLOWED, nothing sent", () => {
    setup(false);
    const c = agentCall();
    call(c);
    expect(executes()).toEqual([]);
    expect(h.links.fails).toMatchObject([{ callId: c.callId, code: "NOT_ALLOWED" }]);
  });

  it("turned off mid-queue: what waits is refused, the running one finishes", () => {
    const { result: hook } = setup();
    const [a, b] = [agentCall({ code: "a" }), agentCall({ code: "b" })];
    act(() => {
      h.links.deps!.onCall(a);
      h.links.deps!.onCall(b);
    });
    deliver("SETTINGS_CHANGED", { ...settings, allowAgents: false });
    expect(hook.current.settings.allowAgents).toBe(false);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(h.links.replies.map((r) => r.callId)).toEqual([a.callId]);
    expect(h.links.fails).toMatchObject([{ callId: b.callId, code: "NOT_ALLOWED" }]);
    expect(executes()).toHaveLength(1);
  });

  it("AGENT_HELPERS with none refuses everything queued", () => {
    setup();
    const [a, b] = [agentCall({ code: "a" }), agentCall({ code: "b" })];
    act(() => {
      h.links.deps!.onCall(a);
      h.links.deps!.onCall(b);
    });
    deliver("AGENT_HELPERS", {
      panel: { year: 2025, appVersion: "20", major: 20, cc3Version: "1" },
      helpers: [],
    });
    expect(h.links.updates).toHaveLength(1);
    expect(h.links.fails).toMatchObject([{ callId: b.callId, code: "NOT_ALLOWED" }]);
  });

  it("a malformed AGENT_HELPERS changes nothing", () => {
    setup();
    deliver("AGENT_HELPERS", { helpers: "x" });
    expect(h.links.updates).toEqual([]);
  });

  it("a dropped (cancelled) call is taken out of the queue", () => {
    setup();
    const [a, b] = [agentCall({ code: "a" }), agentCall({ code: "b" })];
    act(() => {
      h.links.deps!.onCall(a);
      h.links.deps!.onCall(b);
    });
    act(() => h.links.deps!.onDrop(b.callId));
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(executes()).toHaveLength(1);
  });

  it("a call past its deadline, or whose socket is gone, is never started", () => {
    setup();
    const running = agentCall({ code: "first" });
    const late = agentCall({ code: "late", deadline: Date.now() + 10 });
    const gone = agentCall({ code: "gone" });
    act(() => {
      h.links.deps!.onCall(running);
      h.links.deps!.onCall(late);
      h.links.deps!.onCall(gone);
    });
    h.links.alive.delete(gone.callId);
    const later = Date.now() + 1000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    vi.restoreAllMocks();
    expect(executes()).toHaveLength(1);
    expect(h.links.fails.map((f) => [f.callId, f.code])).toEqual([
      [late.callId, "EXPIRED"],
      [gone.callId, "EXPIRED"],
    ]);
  });
});

describe("review r-mv9ykqd4", () => {
  const busy = {
    ok: false,
    result: undefined,
    error: {
      dataType: "ERROR",
      response: { name: "Error", message: "A console command is already running" },
    },
  } as const;

  it("an engine-busy answer goes back once, never retried", () => {
    vi.useFakeTimers();
    setup();
    const c = agentCall();
    call(c);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId, busy));
    expect(h.links.replies).toMatchObject([{ callId: c.callId, value: { ok: false } }]);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(executes()).toHaveLength(1);
  });

  it("a result for a run from before a reload never opens the gate", () => {
    setup();
    const [a, b] = [agentCall({ code: "a" }), agentCall({ code: "b" })];
    act(() => {
      h.links.deps!.onCall(a);
      h.links.deps!.onCall(b);
    });
    deliver("EXEC_RESULT", result("from-before-the-reload"));
    expect(executes().map((e) => e.code)).toEqual(["a"]);
    expect(h.links.replies).toEqual([]);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(executes().map((e) => e.code)).toEqual(["a", "b"]);
  });

  it("an ExtendScript call is started only once Babel is done", async () => {
    setup();
    const c = agentCall({ engine: "extendscript", code: "app.name" });
    call(c);
    expect(h.links.started).toEqual([]);
    expect(executes()).toEqual([]);
    await act(async () => {});
    expect(h.links.started).toEqual([c.callId]);
    expect(executes()[0]).toMatchObject({ code: "/*babel*/app.name" });
  });

  it("a call cancelled while Babel runs is never sent, and the gate opens", async () => {
    setup();
    const c = agentCall({ engine: "extendscript", code: "app.name" });
    const next = agentCall({ code: "next" });
    call(c);
    h.links.alive.delete(c.callId); // the helper's cancel, through AgentLinks
    call(next);
    await act(async () => {});
    expect(executes().map((e) => e.code)).toEqual(["next"]);
    expect(h.links.started).toEqual([next.callId]);
  });

  it("turned off: the waiting calls are refused before the links close", () => {
    setup();
    const [a, b] = [agentCall({ code: "a" }), agentCall({ code: "b" })];
    act(() => {
      h.links.deps!.onCall(a);
      h.links.deps!.onCall(b);
    });
    deliver("AGENT_HELPERS", {
      panel: { year: 2025, appVersion: "20", major: 20, cc3Version: "1" },
      helpers: [],
    });
    expect(h.links.order).toEqual([`fail:${b.callId}`, "update"]);
  });

  it("settings apply at once: a call right after Allow agents is turned on starts", () => {
    setup(false);
    const c = agentCall();
    act(() => {
      h.receivers.get("SETTINGS_CHANGED")!({ ...settings, allowAgents: true });
      h.links.deps!.onCall(c);
    });
    expect(executes()).toHaveLength(1);
    expect(h.links.fails).toEqual([]);
  });
});

describe("the status", () => {
  it("exposes the welcomed links for the status bar", () => {
    const { result: hook } = setup();
    expect(hook.current.agents).toEqual([]);
    act(() => h.links.deps!.onStatus([{ helperId: "a", client: "claude-code" }]));
    expect(hook.current.agents).toEqual([{ helperId: "a", client: "claude-code" }]);
  });
});

describe("highlight", () => {
  it("waits for a run, goes to the host with its arguments, and holds the gate until answered", () => {
    setup();
    const run = agentCall({ code: "run" });
    const hl = agentCall({
      tool: "highlight",
      args: { target: "/document[@id=1]", zoom: false },
    } as Partial<AgentCall>);
    const after = agentCall({ code: "after" });
    act(() => {
      h.links.deps!.onCall(run);
      h.links.deps!.onCall(hl);
      h.links.deps!.onCall(after);
    });
    expect(h.sent.some((m) => m.action === "AGENT_CALL")).toBe(false);
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(h.sent.filter((m) => m.action === "AGENT_CALL")).toEqual([
      {
        action: "AGENT_CALL",
        payload: {
          callId: hl.callId,
          tool: "highlight",
          args: { target: "/document[@id=1]", zoom: false },
        },
      },
    ]);
    expect(h.links.started).toContain(hl.callId);
    deliver("AGENT_ANSWER", { callId: "someone-else", value: {} });
    expect(executes()).toHaveLength(1);
    deliver("AGENT_ANSWER", { callId: hl.callId, value: { kind: "item" } });
    expect(h.links.replies.at(-1)).toEqual({ callId: hl.callId, value: { kind: "item" } });
    expect(executes().map((e) => e.code)).toEqual(["run", "after"]);
  });

  it("a host error is a FAILED reply, and the queue goes on (negative)", () => {
    setup();
    const hl = agentCall({ tool: "highlight", args: { target: "/x" } } as Partial<AgentCall>);
    const after = agentCall({ code: "after" });
    act(() => {
      h.links.deps!.onCall(hl);
      h.links.deps!.onCall(after);
    });
    deliver("AGENT_ANSWER", { callId: hl.callId, error: "Nothing has that specifier" });
    expect(h.links.fails).toEqual([
      { callId: hl.callId, code: "FAILED", message: "Nothing has that specifier" },
    ]);
    expect(executes().map((e) => e.code)).toEqual(["after"]);
  });
});

describe("wait_for_selection", () => {
  const select = (label: string | null) => act(() => notifySelection(label));
  const waitCall = (timeoutMs = 60_000) =>
    agentCall({ tool: "wait_for_selection", args: { timeoutMs } } as Partial<AgentCall>);
  const contextReads = () => h.sent.filter((m) => m.action === "AGENT_CALL");
  const context = (items: number) => ({
    indesign: { year: 2025, version: "20.5", locale: null },
    cc3: { version: "0", undoPerCommand: false, transpileBypass: false },
    documents: [
      {
        specifier: "/document[@id=1]",
        name: "a.indd",
        active: true,
        saved: false,
        modified: false,
        path: null,
        pages: 1,
      },
    ],
    selection: {
      total: items,
      items: Array.from({ length: items }, (_, i) => ({
        constructorName: "Rectangle",
        specifier: `/document[@id=1]//rectangle[@id=${i}]`,
      })),
    },
    units: null,
  });

  it("waits beside the queue: the user's runs go on, and the console shows who waits", () => {
    vi.useFakeTimers();
    const { result: hook } = setup();
    const w = waitCall();
    call(w);
    expect(hook.current.waiting).toEqual({ client: "claude-code" });
    expect(h.links.started).not.toContain(w.callId);
    const run = agentCall({ code: "next" });
    call(run);
    expect(executes().map((e) => e.code)).toEqual(["next"]);
  });

  it("the user's selection ends it: read through the queue, answered with the selection and its document", () => {
    vi.useFakeTimers();
    const { result: hook } = setup();
    const w = waitCall();
    call(w);
    act(() => vi.advanceTimersByTime(1000));
    select("Rectangle");
    expect(contextReads()).toEqual([
      { action: "AGENT_CALL", payload: { callId: w.callId, tool: "get_context", args: {} } },
    ]);
    expect(hook.current.waiting).toBeNull();
    deliver("AGENT_ANSWER", { callId: w.callId, value: context(1) });
    expect(h.links.replies).toEqual([
      {
        callId: w.callId,
        value: {
          selected: true,
          document: { name: "a.indd", specifier: "/document[@id=1]" },
          selection: context(1).selection,
        },
      },
    ]);
  });

  it("ignores selections during a run, just after one, and a deselect (negative)", () => {
    vi.useFakeTimers();
    setup();
    const w = waitCall();
    call(w);
    const run = agentCall({ code: "app.select(x)" });
    call(run);
    select("Rectangle"); // the run's own
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    select("Rectangle"); // still the run's: it just ended
    act(() => vi.advanceTimersByTime(SETTLE_MS));
    select(null);
    expect(contextReads()).toEqual([]);
    select("TextFrame");
    expect(contextReads()).toHaveLength(1);
  });

  it("waits on when the read finds nothing selected after all (negative)", () => {
    vi.useFakeTimers();
    const { result: hook } = setup();
    const w = waitCall();
    call(w);
    act(() => vi.advanceTimersByTime(1000));
    select("Rectangle");
    deliver("AGENT_ANSWER", { callId: w.callId, value: context(0) });
    expect(h.links.replies).toEqual([]);
    expect(hook.current.waiting).toEqual({ client: "claude-code" });
    act(() => vi.advanceTimersByTime(1000));
    select("Oval");
    deliver("AGENT_ANSWER", { callId: w.callId, value: context(2) });
    expect(h.links.replies[0]).toMatchObject({ callId: w.callId, value: { selected: true } });
  });

  it("a read selects nothing: a click right after an empty one is heard (review r-mvdrij26)", () => {
    vi.useFakeTimers();
    setup();
    const w = waitCall();
    call(w);
    act(() => vi.advanceTimersByTime(1000));
    select("Rectangle");
    deliver("AGENT_ANSWER", { callId: w.callId, value: context(0) });
    select("Oval");
    expect(contextReads()).toHaveLength(2);
  });

  it("times out with its answer, and the console no longer shows it", () => {
    vi.useFakeTimers();
    const { result: hook } = setup();
    const w = waitCall(5000);
    call(w);
    act(() => vi.advanceTimersByTime(4999));
    expect(h.links.replies).toEqual([]);
    act(() => vi.advanceTimersByTime(1));
    expect(h.links.replies).toEqual([
      { callId: w.callId, value: { selected: false, reason: "timeout" } },
    ]);
    expect(hook.current.waiting).toBeNull();
    select("Rectangle");
    expect(contextReads()).toEqual([]);
  });

  it("the console's Cancel answers cancelled", () => {
    vi.useFakeTimers();
    const { result: hook } = setup();
    const w = waitCall();
    call(w);
    act(() => hook.current.cancelWait());
    expect(h.links.replies).toEqual([
      { callId: w.callId, value: { selected: false, reason: "cancelled" } },
    ]);
    expect(hook.current.waiting).toBeNull();
  });

  it("the agent's cancel ends it with no answer; a second wait meanwhile is BUSY (negative)", () => {
    vi.useFakeTimers();
    const { result: hook } = setup();
    const w = waitCall();
    call(w);
    const second = waitCall();
    call(second);
    expect(h.links.fails).toEqual([
      { callId: second.callId, code: "BUSY", message: expect.stringMatching(/already waiting/) },
    ]);
    act(() => h.links.deps!.onDrop(w.callId));
    expect(hook.current.waiting).toBeNull();
    act(() => vi.advanceTimersByTime(120_000));
    select("Rectangle");
    expect(h.links.replies).toEqual([]);
    expect(contextReads()).toEqual([]);
  });

  it("is refused while Allow agents is off, and refused when it is turned off (negative)", () => {
    vi.useFakeTimers();
    setup(false);
    const off = waitCall();
    call(off);
    expect(h.links.fails.map((f) => [f.callId, f.code])).toEqual([[off.callId, "NOT_ALLOWED"]]);
    const { result: hook } = setup(true);
    const w = waitCall();
    call(w);
    deliver("AGENT_HELPERS", {
      panel: { year: 2025, appVersion: "20.5", major: 20, cc3Version: "0" },
      helpers: [],
    });
    expect(h.links.fails.map((f) => [f.callId, f.code])).toContainEqual([w.callId, "NOT_ALLOWED"]);
    expect(hook.current.waiting).toBeNull();
  });
});

describe("a transpile that rejects, and the hook's own receivers", () => {
  const REGRESSION = { tags: ["regression"] };

  it(
    "the user's ExtendScript command ends with an error and the gate opens",
    REGRESSION,
    async () => {
      const { result: hook } = renderHook(() => useConsole());
      deliver("STATE_RESTORED", {
        entries: [],
        inputHistory: [],
        settings: { ...settings, engine: "extendscript" },
      });
      await act(async () => hook.current.execute("@@reject"));
      const entry = hook.current.entries.at(-1)!;
      expect(entry.input).toBe("@@reject");
      expect(entry.result).toMatchObject({
        ok: false,
        error: {
          dataType: "ERROR",
          response: { message: expect.stringContaining("chunk failed") },
        },
      });
      expect(hook.current.running).toBe(false);
      expect(executes()).toHaveLength(0);
      // The console is not stuck: the next command goes out.
      await act(async () => hook.current.execute("app.name"));
      expect(executes()).toMatchObject([{ code: "/*babel*/app.name" }]);
    },
  );

  it("an agent's ExtendScript run is answered, and the next call starts", REGRESSION, async () => {
    setup();
    const c = agentCall({ engine: "extendscript", code: "@@reject" });
    const next = agentCall({ engine: "uxp", code: "1" });
    await act(async () => {
      h.links.deps!.onCall(c);
      h.links.deps!.onCall(next);
    });
    expect(h.links.replies[0]).toMatchObject({
      callId: c.callId,
      value: { ok: false, error: { dataType: "ERROR" } },
    });
    expect(executes()).toMatchObject([{ engine: "uxp", code: "1" }]);
  });

  it("unmounting unregisters every receiver it registered", REGRESSION, () => {
    const hook = renderHook(() => useConsole());
    expect(h.receivers.size).toBeGreaterThan(0);
    hook.unmount();
    expect([...h.receivers.keys()]).toEqual([]);
  });
});

describe("an EXECUTE that cannot be sent ends its run and opens the gate", () => {
  const failed = {
    ok: false,
    error: {
      dataType: "ERROR",
      response: {
        message: "The panel could not send the command to InDesign: Error: bridge down",
      },
    },
  };

  it.for(["uxp", "extendscript"])(
    "the user's %s command shows the error, and the next one goes out",
    async (engine) => {
      const { result: hook } = renderHook(() => useConsole());
      deliver("STATE_RESTORED", {
        entries: [],
        inputHistory: [],
        settings: { ...settings, engine },
      });
      h.throwOn.action = "EXECUTE";
      await act(async () => hook.current.execute("first"));
      expect(hook.current.entries.at(-1)).toMatchObject({ input: "first", result: failed });
      expect(hook.current.running).toBe(false);
      expect(executes()).toHaveLength(0);
      await act(async () => hook.current.execute("second"));
      expect(executes().map((e) => e.code)).toEqual([
        engine === "extendscript" ? "/*babel*/second" : "second",
      ]);
    },
  );

  it(":reset shows the error, and the next command goes out", async () => {
    const { result: hook } = setup();
    h.throwOn.action = "EXECUTE";
    act(() => hook.current.execute(":reset"));
    expect(hook.current.entries.at(-1)).toMatchObject({ input: ":reset", result: failed });
    expect(hook.current.running).toBe(false);
    act(() => hook.current.execute("after"));
    expect(executes().map((e) => e.code)).toEqual(["after"]);
  });

  it("an agent's run fails FAILED once, and the next call runs", () => {
    setup();
    h.throwOn.action = "EXECUTE";
    const first = agentCall({ code: "first" });
    const after = agentCall({ code: "after" });
    act(() => {
      h.links.deps!.onCall(first);
      h.links.deps!.onCall(after);
    });
    expect(h.links.fails).toEqual([
      {
        callId: first.callId,
        code: "FAILED",
        message: "The panel could not send the command to InDesign: Error: bridge down",
      },
    ]);
    expect(h.links.replies).toEqual([]);
    expect(executes().map((e) => e.code)).toEqual(["after"]);
  });

  it("a send that works leaves the run open until its result (negative)", () => {
    const { result: hook } = setup();
    act(() => hook.current.execute("ok"));
    expect(hook.current.running).toBe(true);
    expect(hook.current.entries.at(-1)!.result).toBeUndefined();
    deliver("EXEC_RESULT", result(executes()[0]!.requestId));
    expect(hook.current.running).toBe(false);
  });
});
