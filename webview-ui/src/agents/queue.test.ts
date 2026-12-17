import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  AgentHostCall,
  AgentContext,
  ConsoleSettings,
  ExecuteResult,
} from "../../../types/messages";
import type { AgentCall } from "./link";
import { SETTLE_MS } from "./wait";

vi.mock("../utils/es-transpile", () => ({
  preloadTranspiler: () => {},
  transpileForExtendScript: async (src: string) => ({ ok: true, code: `/*babel*/${src}` }),
}));

const { AgentQueue, agentRunValue } = await import("./queue");

/** useConsole.agents.test.ts is the same logic through the hook. */

const NOW = 1_000_000;
const settings = (allowAgents = true) =>
  ({ allowAgents, transpileBypass: false }) as ConsoleSettings;

function setup(allowAgents = true) {
  const alive = new Set<string>();
  const log = {
    sent: [] as AgentHostCall[],
    started: [] as string[],
    replies: [] as { callId: string; value: unknown }[],
    fails: [] as { callId: string; code: string; message: string }[],
    runs: [] as { code: string; requestId: string }[],
    waiting: [] as ({ client: string } | null)[],
  };
  const flags = { settings: settings(allowAgents), sendThrows: false };
  const links = {
    alive: (id: string) => alive.has(id),
    started: (id: string) => void log.started.push(id),
    reply: (callId: string, value: unknown) => {
      alive.delete(callId);
      log.replies.push({ callId, value });
    },
    fail: (callId: string, code: string, message: string) => {
      alive.delete(callId);
      log.fails.push({ callId, code, message });
    },
  };
  let n = 0;
  // eslint-disable-next-line prefer-const
  let queue: InstanceType<typeof AgentQueue>;
  queue = new AgentQueue({
    links: links as never,
    send: (call) => {
      if (flags.sendThrows) {
        flags.sendThrows = false;
        throw new Error("bridge down");
      }
      log.sent.push(call);
    },
    getSettings: () => flags.settings,
    getEntries: () => [],
    runCode: (input, _engine, _origin, _prepared, _sandbox, agentRun) => {
      const requestId = `req-${++n}`;
      queue.beginRun(requestId, agentRun);
      log.runs.push({ code: input, requestId });
      return requestId;
    },
    addEntry: () => {},
    lookup: () => undefined,
    onWaiting: (w) => void log.waiting.push(w),
  });
  const make = (over: Record<string, unknown> = {}) => {
    const callId = `call-${++n}`;
    alive.add(callId);
    return {
      callId,
      tool: "run_script",
      engine: "uxp",
      code: "app.name",
      deadline: Date.now() + 60_000,
      client: "claude-code",
      ...over,
    } as AgentCall;
  };
  return { queue, log, flags, make, alive };
}

const result = (requestId: string): ExecuteResult => ({
  requestId,
  engine: "uxp",
  ok: true,
  result: { dataType: "STRING", response: "x" },
  logs: [],
  durationMs: 1,
});

const context = (total: number): AgentContext =>
  ({
    indesign: { year: 2025, version: "20.5", locale: null },
    cc3: { version: "0", undoPerCommand: false, transpileBypass: false },
    documents: [{ specifier: "/document[@id=1]", name: "a.indd", active: true }],
    selection: { total, items: [] },
    units: null,
  }) as unknown as AgentContext;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("the run gate", () => {
  it("starts one call; the next waits for the run's result", () => {
    const { queue, log, make } = setup();
    queue.onCall(make({ code: "a" }));
    queue.onCall(make({ code: "b" }));
    expect(queue.busy).toBe(true);
    expect(log.runs.map((r) => r.code)).toEqual(["a"]);
    queue.runEnded(result(log.runs[0]!.requestId));
    queue.pump();
    expect(log.runs.map((r) => r.code)).toEqual(["a", "b"]);
    expect(log.replies).toMatchObject([{ value: { ok: true } }]);
  });

  it("holds while the user's own run holds it, and goes on when that ends", () => {
    const { queue, log, make } = setup();
    queue.hold();
    queue.beginRun("user-1");
    queue.onCall(make({ code: "a" }));
    expect(log.runs).toEqual([]);
    expect(queue.isActiveRun("user-1")).toBe(true);
    queue.runEnded(result("user-1"));
    expect(queue.busy).toBe(false);
    queue.pump();
    expect(log.runs.map((r) => r.code)).toEqual(["a"]);
  });

  it("only the active run's end is the gate's, and a run's end answers its call once (negative)", () => {
    const { queue, log, make } = setup();
    queue.onCall(make());
    expect(queue.isActiveRun("someone-else")).toBe(false);
    queue.runEnded(result(log.runs[0]!.requestId));
    queue.runEnded(result(log.runs[0]!.requestId));
    expect(log.replies).toHaveLength(1);
  });

  it("a run whose EXECUTE could not be sent fails its call and opens the gate", () => {
    const { queue, log, make } = setup();
    queue.onCall(make({ code: "a" }));
    queue.onCall(make({ code: "b" }));
    queue.runFailed(result(log.runs[0]!.requestId), "could not send");
    queue.pump();
    expect(log.fails).toMatchObject([{ code: "FAILED", message: "could not send" }]);
    expect(log.replies).toEqual([]);
    expect(log.runs.map((r) => r.code)).toEqual(["a", "b"]);
  });

  it("a call that may not start is answered and skipped: expired, closed socket, agents off (negative)", () => {
    const { queue, log, make, alive } = setup();
    queue.hold();
    const expired = make({ deadline: NOW - 1 });
    const closed = make();
    alive.delete(closed.callId);
    const ok = make({ code: "ok" });
    for (const c of [expired, closed, ok]) queue.onCall(c);
    queue.runEnded(result("none"));
    queue.pump();
    expect(log.fails.map((f) => [f.callId, f.code])).toEqual([
      [expired.callId, "EXPIRED"],
      [closed.callId, "EXPIRED"],
    ]);
    expect(log.runs.map((r) => r.code)).toEqual(["ok"]);

    const off = setup(false);
    off.queue.onCall(off.make());
    expect(off.log.fails).toMatchObject([{ code: "NOT_ALLOWED" }]);
    expect(off.log.runs).toEqual([]);
    expect(off.queue.busy).toBe(false);
  });

  it("dropAll refuses what is queued, and a call the helper dropped never starts", () => {
    const { queue, log, make } = setup();
    queue.hold();
    const a = make({ code: "a" });
    const b = make({ code: "b" });
    queue.onCall(a);
    queue.onCall(b);
    queue.onDrop(a.callId);
    queue.dropAll("off");
    expect(log.fails).toEqual([{ callId: b.callId, code: "NOT_ALLOWED", message: "off" }]);
    queue.runEnded(result("none"));
    queue.pump();
    expect(log.runs).toEqual([]);
  });
});

describe("host calls [T161]", () => {
  it("sends an AGENT_CALL with the tool's args, holds the gate until the answer, then goes on", () => {
    const { queue, log, make } = setup();
    const insp = make({ tool: "inspect", args: { target: "/document[@id=1]", offset: 2 } });
    queue.onCall(insp);
    queue.onCall(make({ code: "after" }));
    expect(log.sent).toEqual([
      { callId: insp.callId, tool: "inspect", args: { target: "/document[@id=1]", offset: 2 } },
    ]);
    expect(log.started).toContain(insp.callId);
    expect(log.runs).toEqual([]);
    queue.onAnswer({ callId: insp.callId, value: { total: 0 } });
    expect(log.replies).toEqual([{ callId: insp.callId, value: { total: 0 } }]);
    expect(log.runs.map((r) => r.code)).toEqual(["after"]);
  });

  it.for(["inspect", "render", "highlight", "outline"] as const)(
    "%s goes to the host as one AGENT_CALL, its args as the helper gave them",
    (tool) => {
      const { queue, log, make } = setup();
      const c = make({ tool, args: { x: 1 } });
      queue.onCall(c);
      expect(log.sent).toEqual([{ callId: c.callId, tool, args: { x: 1 } }]);
    },
  );

  it("get_context goes with no args", () => {
    const { queue, log, make } = setup();
    const c = make({ tool: "get_context" });
    queue.onCall(c);
    expect(log.sent).toEqual([{ callId: c.callId, tool: "get_context", args: {} }]);
  });

  it("an error answer fails the call; a stray, malformed or repeated answer changes nothing (negative)", () => {
    const { queue, log, make } = setup();
    const c = make({ tool: "outline", args: {} });
    queue.onCall(c);
    queue.onAnswer({ callId: "someone-else", value: {} });
    queue.onAnswer({ value: {} });
    queue.onAnswer(null);
    queue.onAnswer("x");
    expect(queue.busy).toBe(true);
    expect(log.replies).toEqual([]);
    queue.onAnswer({ callId: c.callId, error: "No document is open" });
    queue.onAnswer({ callId: c.callId, value: {} });
    expect(log.fails).toEqual([
      { callId: c.callId, code: "FAILED", message: "No document is open" },
    ]);
    expect(log.replies).toEqual([]);
  });

  it.for([
    ["inspect", "malformed inspection"],
    ["get_context", "malformed context"],
    ["render", "malformed render"],
    ["highlight", "malformed highlight"],
    ["outline", "malformed outline"],
  ] as const)(
    "%s answered with no value and no error fails, worded for the tool (negative)",
    ([tool, message]) => {
      const { queue, log, make } = setup();
      const c = make({ tool, args: {} });
      queue.onCall(c);
      queue.onAnswer({ callId: c.callId, value: "text" });
      expect(log.fails).toEqual([{ callId: c.callId, code: "FAILED", message }]);
      expect(queue.busy).toBe(false);
    },
  );

  it("a send that throws fails the call, opens the gate, and the next call runs (negative)", () => {
    const { queue, log, make, flags } = setup();
    flags.sendThrows = true;
    const c = make({ tool: "render", args: { path: "C:/r.png" } });
    queue.onCall(c);
    queue.onCall(make({ code: "after" }));
    expect(log.fails).toEqual([
      {
        callId: c.callId,
        code: "FAILED",
        message: "The panel could not ask InDesign: Error: bridge down",
      },
    ]);
    expect(log.runs.map((r) => r.code)).toEqual(["after"]);
  });

  it("agents off: refused, nothing sent (negative)", () => {
    const { queue, log, make } = setup(false);
    queue.onCall(make({ tool: "inspect", args: {} }));
    expect(log.sent).toEqual([]);
    expect(log.fails).toMatchObject([{ code: "NOT_ALLOWED" }]);
  });
});

describe("wait_for_selection [T161]", () => {
  const wait = (make: ReturnType<typeof setup>["make"], timeoutMs = 5000) =>
    make({ tool: "wait_for_selection", args: { timeoutMs } });

  it("waits, shows who, and times out with an answer", () => {
    const { queue, log, make } = setup();
    const w = wait(make);
    queue.onCall(w);
    expect(log.waiting).toEqual([{ client: "claude-code" }]);
    vi.advanceTimersByTime(4999);
    expect(log.replies).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(log.replies).toEqual([
      { callId: w.callId, value: { selected: false, reason: "timeout" } },
    ]);
    expect(log.waiting.at(-1)).toBeNull();
  });

  it("the console's Cancel answers cancelled; with nothing waiting it does nothing", () => {
    const { queue, log, make } = setup();
    queue.cancelWait();
    expect(log.replies).toEqual([]);
    const w = wait(make);
    queue.onCall(w);
    queue.cancelWait();
    expect(log.replies).toEqual([
      { callId: w.callId, value: { selected: false, reason: "cancelled" } },
    ]);
    vi.advanceTimersByTime(10_000);
    expect(log.replies).toHaveLength(1);
  });

  it("a second wait is BUSY while one waits (negative)", () => {
    const { queue, log, make } = setup();
    queue.onCall(wait(make));
    const second = wait(make);
    queue.onCall(second);
    expect(log.fails).toMatchObject([{ callId: second.callId, code: "BUSY" }]);
  });

  it("the user's selection reads the selection through the queue, and the read answers the wait", () => {
    const { queue, log, make } = setup();
    const w = wait(make);
    queue.onCall(w);
    queue.onSelection("Rectangle");
    expect(log.waiting.at(-1)).toBeNull();
    // The read is a get_context, never "started".
    expect(log.sent).toEqual([{ callId: w.callId, tool: "get_context", args: {} }]);
    expect(log.started).not.toContain(w.callId);
    queue.onAnswer({ callId: w.callId, value: context(1) });
    expect(log.replies).toMatchObject([{ callId: w.callId, value: { selected: true } }]);
  });

  it("a read that finds nothing selected waits on, to the same deadline", () => {
    const { queue, log, make } = setup();
    const w = wait(make, 5000);
    queue.onCall(w);
    vi.advanceTimersByTime(1000);
    queue.onSelection("Rectangle");
    queue.onAnswer({ callId: w.callId, value: context(0) });
    expect(log.replies).toEqual([]);
    expect(log.waiting.at(-1)).toEqual({ client: "claude-code" });
    vi.advanceTimersByTime(3999);
    expect(log.replies).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(log.replies).toMatchObject([{ value: { selected: false, reason: "timeout" } }]);
  });

  it("a read that errors fails the wait with the host's error (negative)", () => {
    const { queue, log, make } = setup();
    const w = wait(make);
    queue.onCall(w);
    queue.onSelection("Rectangle");
    queue.onAnswer({ callId: w.callId, error: "InDesign is busy" });
    expect(log.fails).toEqual([{ callId: w.callId, code: "FAILED", message: "InDesign is busy" }]);
  });

  it("a selection while a run holds the gate, or just after, is the script's and ends nothing (negative)", () => {
    const { queue, log, make } = setup();
    queue.onCall(make({ code: "select()" }));
    queue.onCall(wait(make));
    queue.onSelection("Rectangle");
    expect(log.sent).toEqual([]);
    queue.runEnded(result(log.runs[0]!.requestId));
    vi.advanceTimersByTime(SETTLE_MS - 1);
    queue.onSelection("Rectangle");
    expect(log.sent).toEqual([]);
    vi.advanceTimersByTime(1);
    queue.onSelection("Rectangle");
    expect(log.sent).toHaveLength(1);
  });

  it("a highlight's answer counts as the script's selection; an inspect's does not", () => {
    for (const [tool, userEvent] of [
      ["highlight", false],
      ["inspect", true],
    ] as const) {
      const { queue, log, make } = setup();
      const c = make({ tool, args: tool === "highlight" ? { target: "/x" } : {} });
      queue.onCall(c);
      queue.onCall(wait(make));
      queue.onAnswer({ callId: c.callId, value: {} });
      queue.onSelection("Rectangle");
      expect(log.sent.filter((m) => m.tool === "get_context").length, tool).toBe(userEvent ? 1 : 0);
    }
  });

  it("a null selection label, and no wait, end nothing (negative)", () => {
    const { queue, log, make } = setup();
    queue.onSelection("Rectangle");
    queue.onCall(wait(make));
    queue.onSelection(null);
    expect(log.sent).toEqual([]);
    expect(log.waiting).toEqual([{ client: "claude-code" }]);
  });

  it("the helper dropping the wait, a dropAll and dispose each stop it without an answer or a timer", () => {
    for (const stop of [
      (q: ReturnType<typeof setup>["queue"], id: string) => q.onDrop(id),
      (q: ReturnType<typeof setup>["queue"]) => q.dropAll("off"),
      (q: ReturnType<typeof setup>["queue"]) => q.dispose(),
    ]) {
      const { queue, log, make } = setup();
      const w = wait(make);
      queue.onCall(w);
      stop(queue, w.callId);
      expect(log.waiting.at(-1)).toBeNull();
      vi.advanceTimersByTime(10_000);
      expect(log.replies).toEqual([]);
    }
  });

  it("agents off: the wait is refused and nothing waits (negative)", () => {
    const { queue, log, make } = setup(false);
    queue.onCall(wait(make));
    expect(log.fails).toMatchObject([{ code: "NOT_ALLOWED" }]);
    expect(log.waiting).toEqual([]);
  });
});

describe("agentRunValue", () => {
  it("is CC3's envelope, with babel only when it is known", () => {
    expect(agentRunValue(result("r"))).toEqual({
      ok: true,
      value: { dataType: "STRING", response: "x" },
      logs: [],
      durationMs: 1,
    });
    expect(agentRunValue(result("r"), true)).toMatchObject({ babel: true });
  });
});
