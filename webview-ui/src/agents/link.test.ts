import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  HELLO_TIMEOUT_MS,
  helperProof,
  MAX_REPLY_BYTES,
  panelProof,
  PING_MS,
} from "../../../types/agent-link";
import type { AgentHelper, AgentHelpers } from "../../../types/messages";
import {
  AgentLinks,
  BACKOFF_MAX_MS,
  BACKOFF_MIN_MS,
  WELCOME_WAIT_MS,
  type AgentCall,
} from "./link";

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  deliver(frame: unknown) {
    this.onmessage?.({ data: typeof frame === "string" ? frame : JSON.stringify(frame) });
  }
  welcome(token = tokens.get(this.url) ?? "", client = "claude-code") {
    this.open();
    this.deliver({
      t: "welcome",
      protocol: 1,
      helperId: "x",
      client,
      proof: helperProof(token, this.nonce()),
    });
  }
  nonce() {
    return (this.sent.find((f) => f.t === "hello") as { nonce: string }).nonce;
  }
  last(t: string) {
    return this.sent.filter((f) => f.t === t).at(-1);
  }
}

const panel = { year: 2025, appVersion: "20.5", major: 20, cc3Version: "1.0.0" };
const tokens = new Map<string, string>();
const helper = (id: string, port = 5000, client = "claude-code"): AgentHelper => {
  tokens.set(`ws://127.0.0.1:${port}`, `${id}-token`);
  return { helperId: id, port, token: `${id}-token`, client };
};
const list = (...helpers: AgentHelper[]): AgentHelpers => ({ panel, helpers });
const NOW = 1_000_000;

let calls: AgentCall[];
let dropped: string[];
let statuses: { helperId: string; client: string }[][];
let links: AgentLinks;

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  calls = [];
  dropped = [];
  statuses = [];
  links = new AgentLinks({
    onCall: (c) => calls.push(c),
    onDrop: (id) => dropped.push(id),
    onStatus: (s) => statuses.push(s),
    WebSocket: FakeSocket as unknown as typeof WebSocket,
    now: () => NOW,
  });
});
afterEach(() => {
  links.dispose();
  vi.useRealTimers();
});

const call = (id: number, over: Record<string, unknown> = {}) => ({
  t: "call",
  id,
  tool: "run_script",
  args: { engine: "uxp", code: "1+1" },
  deadline: NOW + 5000,
  ...over,
});

describe("the handshake", () => {
  it("connects to each helper on 127.0.0.1 and says hello with its token and the panel", () => {
    links.update(list(helper("a", 5001), helper("b", 5002)));
    expect(FakeSocket.all.map((s) => s.url)).toEqual([
      "ws://127.0.0.1:5001",
      "ws://127.0.0.1:5002",
    ]);
    const s = FakeSocket.all[0]!;
    s.open();
    expect(s.sent).toEqual([
      {
        t: "hello",
        protocol: 1,
        nonce: expect.stringMatching(/^[0-9a-f]{64}$/),
        proof: panelProof("a-token", s.nonce()),
        panel,
      },
    ]);
    expect(JSON.stringify(s.sent)).not.toContain("a-token");
  });

  it("a welcome that does not prove the token is no link: closed, no calls, retried", () => {
    links.update(list(helper("a")));
    const s = FakeSocket.all[0]!;
    s.welcome("someone-elses-token");
    expect(s.readyState).toBe(3);
    expect(statuses).toEqual([]);
    s.deliver(call(1));
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(BACKOFF_MIN_MS);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("a welcome proving another nonce is refused", () => {
    links.update(list(helper("a")));
    const s = FakeSocket.all[0]!;
    s.open();
    s.deliver({
      t: "welcome",
      protocol: 1,
      helperId: "x",
      client: "c",
      proof: helperProof("a-token", "00".repeat(32)),
    });
    expect(s.readyState).toBe(3);
  });

  it("each connection says hello with a fresh nonce", () => {
    links.update(list(helper("a")));
    FakeSocket.all[0]!.open();
    FakeSocket.all[0]!.close();
    vi.advanceTimersByTime(BACKOFF_MIN_MS);
    FakeSocket.all[1]!.open();
    expect(FakeSocket.all[1]!.nonce()).not.toBe(FakeSocket.all[0]!.nonce());
  });

  it("the welcome's client name is shown, cleaned", () => {
    links.update(list(helper("a", 5000, "agent")));
    FakeSocket.all[0]!.welcome(undefined, "claude\u0000-code");
    expect(statuses.at(-1)).toEqual([{ helperId: "a", client: "claude-code" }]);
  });

  it("reports a link once welcomed, and its loss", () => {
    links.update(list(helper("a")));
    expect(statuses).toEqual([]);
    FakeSocket.all[0]!.welcome();
    expect(statuses).toEqual([[{ helperId: "a", client: "claude-code" }]]);
    FakeSocket.all[0]!.close();
    expect(statuses.at(-1)).toEqual([]);
  });

  it("ignores garbage, and calls before the welcome", () => {
    links.update(list(helper("a")));
    const s = FakeSocket.all[0]!;
    s.open();
    s.deliver("not json");
    s.deliver({ t: "call", id: 1 });
    s.deliver(call(1));
    expect(calls).toEqual([]);
    s.deliver({
      t: "welcome",
      protocol: 1,
      helperId: "a",
      client: "c",
      proof: helperProof("a-token", s.nonce()),
    });
    s.deliver(call(2));
    expect(calls).toHaveLength(1);
  });

  it("answers pings, and closes after two missed pongs", () => {
    links.update(list(helper("a")));
    const s = FakeSocket.all[0]!;
    s.welcome();
    s.deliver({ t: "ping" });
    expect(s.last("pong")).toEqual({ t: "pong" });
    vi.advanceTimersByTime(PING_MS * 3);
    expect(s.readyState).toBe(3);
    expect(statuses.at(-1)).toEqual([]);
    vi.advanceTimersByTime(BACKOFF_MIN_MS);
    expect(FakeSocket.all).toHaveLength(2);
  });
});

describe("a socket that is never welcomed", () => {
  it("is closed after the welcome wait and retried after the backoff", () => {
    links.update(list(helper("a")));
    FakeSocket.all[0]!.open();
    vi.advanceTimersByTime(WELCOME_WAIT_MS - 1);
    expect(FakeSocket.all[0]!.readyState).toBe(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all[0]!.readyState).toBe(3);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(BACKOFF_MIN_MS);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("waits longer than the helper's own hello timeout", () => {
    expect(WELCOME_WAIT_MS).toBeGreaterThan(HELLO_TIMEOUT_MS);
  });

  it("a welcome before the deadline keeps the socket", () => {
    links.update(list(helper("a")));
    FakeSocket.all[0]!.welcome();
    vi.advanceTimersByTime(WELCOME_WAIT_MS * 2);
    expect(FakeSocket.all[0]!.readyState).toBe(1);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("a socket closed before the deadline retries once, not twice", () => {
    links.update(list(helper("a")));
    FakeSocket.all[0]!.open();
    FakeSocket.all[0]!.close();
    vi.advanceTimersByTime(WELCOME_WAIT_MS * 2);
    expect(FakeSocket.all).toHaveLength(2);
    expect(FakeSocket.all[1]!.readyState).toBe(0); // not dropped by the old timer
  });

  it("a socket that never opens is not touched by the wait", () => {
    links.update(list(helper("a")));
    vi.advanceTimersByTime(WELCOME_WAIT_MS * 2);
    expect(FakeSocket.all).toHaveLength(1);
    expect(FakeSocket.all[0]!.readyState).toBe(0);
  });

  it("disposing clears the timer: no retry follows", () => {
    links.update(list(helper("a")));
    FakeSocket.all[0]!.open();
    links.dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(WELCOME_WAIT_MS + BACKOFF_MAX_MS);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("a replaced socket's timer does not drop its successor", () => {
    links.update(list(helper("a", 5000)));
    FakeSocket.all[0]!.open();
    vi.advanceTimersByTime(WELCOME_WAIT_MS - 100);
    links.update(list(helper("a", 5009)));
    FakeSocket.all[1]!.open();
    vi.advanceTimersByTime(100);
    expect(FakeSocket.all[1]!.readyState).toBe(1);
  });
});

describe("reconnecting", () => {
  it("backs off from 1 s, doubling to 30 s, while listed", () => {
    links.update(list(helper("a")));
    const delays: number[] = [];
    let last = Date.now();
    for (let i = 0; i < 7; i++) {
      FakeSocket.all.at(-1)!.close();
      const n = FakeSocket.all.length;
      while (FakeSocket.all.length === n) vi.advanceTimersByTime(100);
      delays.push(Date.now() - last);
      last = Date.now();
    }
    expect(delays[0]).toBe(BACKOFF_MIN_MS);
    expect(delays[1]).toBe(BACKOFF_MIN_MS * 2);
    expect(delays.at(-1)).toBe(BACKOFF_MAX_MS);
  });

  it("a welcome resets the backoff", () => {
    links.update(list(helper("a")));
    FakeSocket.all[0]!.close();
    vi.advanceTimersByTime(BACKOFF_MIN_MS);
    FakeSocket.all[1]!.close();
    vi.advanceTimersByTime(BACKOFF_MIN_MS * 2);
    FakeSocket.all[2]!.welcome();
    FakeSocket.all[2]!.close();
    vi.advanceTimersByTime(BACKOFF_MIN_MS);
    expect(FakeSocket.all).toHaveLength(4);
  });

  it("an unlisted helper is closed and never retried", () => {
    links.update(list(helper("a")));
    FakeSocket.all[0]!.welcome();
    links.update(list());
    expect(FakeSocket.all[0]!.readyState).toBe(3);
    vi.advanceTimersByTime(BACKOFF_MAX_MS * 2);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("a new port or token reconnects; a client-only change keeps the socket", () => {
    links.update(list(helper("a", 5000, "agent")));
    const first = FakeSocket.all[0]!;
    first.welcome();
    first.deliver(call(1));
    links.update(list(helper("a", 5000, "claude-code")));
    expect(FakeSocket.all).toHaveLength(1);
    expect(statuses.at(-1)).toEqual([{ helperId: "a", client: "claude-code" }]);
    expect(links.alive(calls[0]!.callId)).toBe(true);
    links.update(list(helper("a", 5009)));
    expect(first.readyState).toBe(3);
    expect(FakeSocket.all.at(-1)!.url).toBe("ws://127.0.0.1:5009");
    expect(dropped).toEqual([calls[0]!.callId]);
  });
});

describe("calls", () => {
  function welcomed(id = "a", port = 5000) {
    links.update(list(helper(id, port)));
    const s = FakeSocket.all.at(-1)!;
    s.welcome();
    return s;
  }

  it("hands a call to the queue under a panel-local id; started and reply go back on its wire id", () => {
    const s = welcomed();
    s.deliver(call(7));
    expect(calls).toEqual([
      {
        callId: expect.any(String),
        tool: "run_script",
        engine: "uxp",
        code: "1+1",
        deadline: NOW + 5000,
        client: "claude-code",
      },
    ]);
    const { callId } = calls[0]!;
    links.started(callId);
    links.reply(callId, { ok: true });
    expect(s.last("started")).toEqual({ t: "started", id: 7 });
    expect(s.last("reply")).toEqual({ t: "reply", id: 7, ok: true, value: { ok: true } });
    expect(links.alive(callId)).toBe(false);
  });

  it("passes get_context through", () => {
    const s = welcomed();
    s.deliver({ t: "call", id: 1, tool: "get_context", args: {}, deadline: NOW + 1 });
    expect(calls[0]).toMatchObject({ tool: "get_context" });
  });

  it("passes lookup_api and inspect through with only the fields each takes", () => {
    const s = welcomed();
    s.deliver({
      t: "call",
      id: 2,
      tool: "lookup_api",
      args: { query: "TextFrame", offset: 5, extra: "dropped" },
      deadline: NOW + 1,
    });
    s.deliver({
      t: "call",
      id: 3,
      tool: "inspect",
      args: { target: "/document[@id=1]", property: "pages", limit: 2, code: "dropped" },
      deadline: NOW + 1,
    });
    expect(calls.map((c) => [c.tool, "args" in c ? c.args : null])).toEqual([
      ["lookup_api", { query: "TextFrame", offset: 5, limit: undefined }],
      ["inspect", { target: "/document[@id=1]", property: "pages", offset: undefined, limit: 2 }],
    ]);
    expect(JSON.stringify(calls[1])).not.toContain("dropped");
  });

  it("passes render through with only the fields it takes", () => {
    const s = welcomed();
    s.deliver({
      t: "call",
      id: 4,
      tool: "render",
      args: { path: "C:/Temp/r.png", page: 2, spread: true, code: "dropped" },
      deadline: NOW + 1,
    });
    expect(calls.map((c) => [c.tool, "args" in c ? c.args : null])).toEqual([
      [
        "render",
        { path: "C:/Temp/r.png", document: undefined, page: 2, spread: true, size: undefined },
      ],
    ]);
    expect(JSON.stringify(calls[0])).not.toContain("dropped");
  });

  it("passes run_script's sandbox and outline through with only their fields", () => {
    const s = welcomed();
    s.deliver({
      t: "call",
      id: 5,
      tool: "run_script",
      args: {
        engine: "uxp",
        code: "1",
        sandbox: {
          path: "C:/Temp/a.indd",
          extra: "dropped",
          render: { path: "C:/Temp/a.png", page: 2, more: "dropped" },
        },
      },
      deadline: NOW + 1,
    });
    s.deliver({
      t: "call",
      id: 6,
      tool: "outline",
      args: { document: "/document[@id=1]", limit: 3, code: "dropped" },
      deadline: NOW + 1,
    });
    expect(calls[0]).toMatchObject({
      tool: "run_script",
      sandbox: {
        path: "C:/Temp/a.indd",
        render: { path: "C:/Temp/a.png", page: 2, spread: undefined, size: undefined },
      },
    });
    expect(calls[1]).toMatchObject({
      tool: "outline",
      args: { document: "/document[@id=1]", limit: 3 },
    });
    expect(JSON.stringify(calls)).not.toContain("dropped");
    s.deliver(call(7));
    expect(calls[2]).not.toHaveProperty("sandbox");
  });

  it("drops a sandbox with a bad path, and an outline with a bad limit (negative)", () => {
    const s = welcomed();
    s.deliver({
      t: "call",
      id: 5,
      tool: "run_script",
      args: { engine: "uxp", code: "1", sandbox: { path: "C:/Temp/a.png" } },
      deadline: NOW + 1,
    });
    s.deliver({ t: "call", id: 6, tool: "outline", args: { limit: 0 }, deadline: NOW + 1 });
    expect(calls).toEqual([]);
  });

  it("drops a render with a bad path or size (negative)", () => {
    const s = welcomed();
    s.deliver({ t: "call", id: 2, tool: "render", args: { path: "r.png" }, deadline: NOW + 1 });
    s.deliver({
      t: "call",
      id: 3,
      tool: "render",
      args: { path: "C:/r.png", size: 10 },
      deadline: NOW + 1,
    });
    expect(calls).toEqual([]);
  });

  it("passes highlight and wait_for_selection through with only the fields they take", () => {
    const s = welcomed();
    s.deliver({
      t: "call",
      id: 6,
      tool: "highlight",
      args: { target: "/document[@id=1]", zoom: false, code: "dropped" },
      deadline: NOW + 1,
    });
    s.deliver({
      t: "call",
      id: 7,
      tool: "wait_for_selection",
      args: { timeoutMs: 5000, code: "dropped" },
      deadline: NOW + 1,
    });
    expect(calls.map((c) => [c.tool, "args" in c ? c.args : null])).toEqual([
      ["highlight", { target: "/document[@id=1]", zoom: false }],
      ["wait_for_selection", { timeoutMs: 5000 }],
    ]);
    expect(JSON.stringify(calls)).not.toContain("dropped");
  });

  it("drops a highlight with no target and a wait out of bounds (negative)", () => {
    const s = welcomed();
    s.deliver({ t: "call", id: 2, tool: "highlight", args: { target: "" }, deadline: NOW + 1 });
    s.deliver({
      t: "call",
      id: 3,
      tool: "wait_for_selection",
      args: { timeoutMs: 10 },
      deadline: NOW + 1,
    });
    expect(calls).toEqual([]);
  });

  it("passes get_history through with only the fields it takes", () => {
    const s = welcomed();
    s.deliver({
      t: "call",
      id: 5,
      tool: "get_history",
      args: { limit: 5, failed: true, by: "user", code: "dropped" },
      deadline: NOW + 1,
    });
    expect(calls.map((c) => [c.tool, "args" in c ? c.args : null])).toEqual([
      ["get_history", { offset: undefined, limit: 5, engine: undefined, failed: true, by: "user" }],
    ]);
    expect(JSON.stringify(calls[0])).not.toContain("dropped");
  });

  it("drops a malformed get_history (negative)", () => {
    const s = welcomed();
    s.deliver({ t: "call", id: 2, tool: "get_history", args: { by: "x" }, deadline: NOW + 1 });
    s.deliver({ t: "call", id: 3, tool: "get_history", args: { limit: 0 }, deadline: NOW + 1 });
    expect(calls).toEqual([]);
  });

  it("drops a malformed lookup_api or inspect (negative)", () => {
    const s = welcomed();
    s.deliver({ t: "call", id: 2, tool: "lookup_api", args: { query: "" }, deadline: NOW + 1 });
    s.deliver({ t: "call", id: 3, tool: "inspect", args: { limit: 0 }, deadline: NOW + 1 });
    expect(calls).toEqual([]);
  });

  it("routes the same wire id from two helpers apart", () => {
    const a = welcomed("a", 5001);
    links.update(list(helper("a", 5001), helper("b", 5002)));
    const b = FakeSocket.all.at(-1)!;
    b.welcome();
    a.deliver(call(1));
    b.deliver(call(1));
    links.reply(calls[1]!.callId, "to b");
    links.reply(calls[0]!.callId, "to a");
    expect(a.last("reply")).toMatchObject({ id: 1, value: "to a" });
    expect(b.last("reply")).toMatchObject({ id: 1, value: "to b" });
  });

  it("refuses a wire id that is still outstanding", () => {
    const s = welcomed();
    s.deliver(call(3));
    s.deliver(call(3, { args: { engine: "uxp", code: "other" } }));
    expect(calls).toHaveLength(1);
  });

  it("drops a call already past its deadline", () => {
    const s = welcomed();
    s.deliver(call(3, { deadline: NOW }));
    expect(calls).toEqual([]);
  });

  it("a cancel drops an unstarted call, never a started one", () => {
    const s = welcomed();
    s.deliver(call(1));
    s.deliver(call(2));
    const [c1, c2] = calls;
    links.started(c2!.callId);
    s.deliver({ t: "cancel", id: 1 });
    s.deliver({ t: "cancel", id: 2 });
    s.deliver({ t: "cancel", id: 99 });
    expect(dropped).toEqual([c1!.callId]);
    expect(links.alive(c2!.callId)).toBe(true);
  });

  it("a closed socket drops unstarted calls; a started one's reply goes nowhere", () => {
    const s = welcomed();
    s.deliver(call(1));
    s.deliver(call(2));
    links.started(calls[1]!.callId);
    s.close();
    expect(dropped).toEqual([calls[0]!.callId]);
    const before = s.sent.length;
    links.reply(calls[1]!.callId, 1);
    expect(s.sent).toHaveLength(before);
  });

  it("an empty list drops every unstarted call", () => {
    const s = welcomed();
    s.deliver(call(1));
    links.update(list());
    expect(dropped).toEqual([calls[0]!.callId]);
  });

  it("a value too large is answered TOO_LARGE", () => {
    const s = welcomed();
    s.deliver(call(1));
    links.reply(calls[0]!.callId, "x".repeat(MAX_REPLY_BYTES));
    expect(s.last("reply")).toMatchObject({ id: 1, ok: false, error: { code: "TOO_LARGE" } });
  });

  it("fail sends the error code", () => {
    const s = welcomed();
    s.deliver(call(1));
    links.fail(calls[0]!.callId, "NOT_ALLOWED", "off");
    expect(s.last("reply")).toEqual({
      t: "reply",
      id: 1,
      ok: false,
      error: { code: "NOT_ALLOWED", message: "off" },
    });
  });
});
