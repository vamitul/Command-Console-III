import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  CLOSE_AUTH,
  CLOSE_PROTOCOL,
  LINK_PROTOCOL,
  type CallFrame,
  type Frame,
} from "../../types/agent-link";
import { helperProof, newNonce } from "../../types/agent-link";
import { FakePanel, hello, PANEL_2025 } from "./fake-panel";
import { IDLE_REASON, LinkServer, MAX_CALLS, MAX_CALLS_PER_LINK } from "./link";

const TOKEN = "12".repeat(32);
const servers: LinkServer[] = [];
const panels: FakePanel[] = [];

async function server(over: Partial<ConstructorParameters<typeof LinkServer>[0]> = {}) {
  let changes = 0;
  const s = new LinkServer({
    token: TOKEN,
    helperId: "helper-1",
    client: () => "claude-code",
    onChange: () => changes++,
    ...over,
  });
  servers.push(s);
  const port = await s.start();
  return { s, port, changes: () => changes };
}
const track = (p: FakePanel) => (panels.push(p), p);
const isCall = (f: Frame): f is CallFrame => f.t === "call";

afterEach(async () => {
  for (const p of panels.splice(0)) p.close();
  for (const s of servers.splice(0)) await s.close();
});

describe("the handshake", () => {
  it("welcomes a panel with the right token and protocol", async () => {
    const { s, port, changes } = await server();
    const p = track(await FakePanel.open(port));
    const nonce = newNonce();
    p.send(hello(TOKEN, PANEL_2025, nonce));
    expect(await p.next((f) => f.t === "welcome")).toEqual({
      t: "welcome",
      protocol: LINK_PROTOCOL,
      helperId: "helper-1",
      client: "claude-code",
      proof: helperProof(TOKEN, nonce),
    });
    expect(s.panels()).toEqual([{ major: 20, panel: PANEL_2025 }]);
    expect(changes()).toBe(1);
  });

  it("closes 4001 on a wrong token", async () => {
    const { s, port } = await server();
    const p = track(await FakePanel.open(port));
    p.send(hello("34".repeat(32)));
    expect(await p.whenClosed()).toEqual({ code: CLOSE_AUTH, reason: "bad token" });
    expect(s.panels()).toEqual([]);
  });

  it("closes 4001 on a hello that carries the token itself instead of a proof", async () => {
    const { port } = await server({ helloTimeoutMs: 200 });
    const p = track(await FakePanel.open(port));
    p.send(
      JSON.stringify({ t: "hello", protocol: LINK_PROTOCOL, token: TOKEN, panel: PANEL_2025 }),
    );
    expect((await p.whenClosed()).code).toBe(CLOSE_AUTH);
  });

  it("closes 4001 on a replayed hello (a nonce already used)", async () => {
    const { port } = await server();
    const frame = hello(TOKEN);
    const first = track(await FakePanel.open(port));
    first.send(frame);
    await first.next((f) => f.t === "welcome");
    const replay = track(await FakePanel.open(port));
    replay.send(frame);
    expect(await replay.whenClosed()).toEqual({ code: CLOSE_AUTH, reason: "bad token" });
  });

  it.for(["http://evil.example", "null", "http://localhost:7515"])(
    "closes 4001 for origin %s",
    async (origin) => {
      const { port } = await server();
      const p = track(await FakePanel.open(port, origin));
      expect(await p.whenClosed()).toEqual({ code: CLOSE_AUTH, reason: "origin not allowed" });
    },
  );

  it("accepts the test origin only when named", async () => {
    const { port } = await server({ testOrigin: "http://localhost:7515" });
    const p = track(await FakePanel.open(port, "http://localhost:7515"));
    p.send(hello(TOKEN));
    await p.next((f) => f.t === "welcome");
    const other = track(await FakePanel.open(port, "http://localhost:7516"));
    expect((await other.whenClosed()).code).toBe(CLOSE_AUTH);
  });

  it("closes 4001 when no hello comes in time", async () => {
    const { port } = await server({ helloTimeoutMs: 100 });
    const p = track(await FakePanel.open(port));
    expect(await p.whenClosed()).toEqual({ code: CLOSE_AUTH, reason: "no hello" });
  });

  it("closes 4002 on another protocol, naming both", async () => {
    const { port } = await server();
    const p = track(await FakePanel.open(port));
    p.send({ ...hello(TOKEN), protocol: 9 });
    const c = await p.whenClosed();
    expect(c.code).toBe(CLOSE_PROTOCOL);
    expect(c.reason).toContain(`protocol ${LINK_PROTOCOL}`);
    expect(c.reason).toContain("panel 9");
  });

  it("ignores malformed frames, before and after the hello", async () => {
    const { port } = await server();
    const p = track(await FakePanel.open(port));
    p.send("not json");
    p.send({ t: "hello", protocol: 1 });
    p.send({ t: "reply", id: 1, ok: true, value: 1 });
    p.send(hello(TOKEN));
    await p.next((f) => f.t === "welcome");
    p.send("{]");
    p.send({ t: "call", id: 1, tool: "get_context", args: {}, deadline: 1 });
    p.send({ t: "ping" });
    expect(await p.next((f) => f.t === "pong")).toEqual({ t: "pong" });
    expect(p.closed).toBeNull();
  });
});

describe("MCP cancellation", () => {
  it("a cancelled request is dropped in the panel and resolves cancelled", async () => {
    const { s, port } = await server();
    const p = track(await FakePanel.welcomed(port, TOKEN));
    const abort = new AbortController();
    const out = s.call(20, "get_context", {}, 5000, abort.signal);
    const call = await p.next(isCall);
    abort.abort();
    expect(await out).toEqual({ kind: "cancelled", started: false });
    expect(await p.next((f) => f.t === "cancel")).toEqual({ t: "cancel", id: call.id });
  });

  it("an already-aborted signal sends nothing", async () => {
    const { s, port } = await server();
    const p = track(await FakePanel.welcomed(port, TOKEN));
    const abort = new AbortController();
    abort.abort();
    expect(await s.call(20, "get_context", {}, 5000, abort.signal)).toEqual({
      kind: "cancelled",
      started: false,
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(p.frames.filter((f) => f.t === "call")).toEqual([]);
  });

  it("an abort after the reply changes nothing", async () => {
    const { s, port } = await server();
    const p = track(await FakePanel.welcomed(port, TOKEN));
    const abort = new AbortController();
    const out = s.call(20, "get_context", {}, 5000, abort.signal);
    const call = await p.next(isCall);
    p.send({ t: "reply", id: call.id, ok: true, value: 1 });
    expect(await out).toMatchObject({ kind: "reply" });
    abort.abort();
    await new Promise((r) => setTimeout(r, 50));
    expect(p.frames.filter((f) => f.t === "cancel")).toEqual([]);
  });
});

describe("calls", () => {
  it("sends a call and resolves with its reply", async () => {
    const { s, port } = await server();
    const p = track(await FakePanel.welcomed(port, TOKEN));
    const out = s.call(20, "run_script", { engine: "uxp", code: "1+1" }, 5000);
    const call = await p.next(isCall);
    expect(call).toMatchObject({ tool: "run_script", args: { engine: "uxp", code: "1+1" } });
    expect(call.deadline).toBeGreaterThan(Date.now());
    p.send({ t: "started", id: call.id });
    p.send({ t: "reply", id: call.id, ok: true, value: { ok: true, value: 2 } });
    expect(await out).toEqual({
      kind: "reply",
      reply: { t: "reply", id: call.id, ok: true, value: { ok: true, value: 2 } },
    });
  });

  it("never reuses an id", async () => {
    const { s, port } = await server();
    const p = track(await FakePanel.welcomed(port, TOKEN));
    const ids = new Set<number>();
    for (let i = 0; i < 3; i++) {
      const out = s.call(20, "get_context", {}, 5000);
      const c = await p.next(isCall);
      ids.add(c.id);
      p.send({ t: "reply", id: c.id, ok: true, value: null });
      await out;
    }
    expect(ids.size).toBe(3);
  });

  it("times out unstarted: cancel sent, started false; a late reply is dropped", async () => {
    const { s, port } = await server();
    const p = track(await FakePanel.welcomed(port, TOKEN));
    const out = s.call(20, "get_context", {}, 150);
    const call = await p.next(isCall);
    expect(await out).toEqual({ kind: "timeout", started: false });
    expect(await p.next((f) => f.t === "cancel")).toEqual({ t: "cancel", id: call.id });
    p.send({ t: "reply", id: call.id, ok: true, value: 1 });
    p.send({ t: "ping" });
    await p.next((f) => f.t === "pong");
  });

  it("times out started: started true", async () => {
    const { s, port } = await server();
    const p = track(await FakePanel.welcomed(port, TOKEN));
    const out = s.call(20, "run_script", { engine: "extendscript", code: "$.sleep(9e9)" }, 200);
    const call = await p.next(isCall);
    p.send({ t: "started", id: call.id });
    expect(await out).toEqual({ kind: "timeout", started: true });
  });

  it("is gone for a major with no panel", async () => {
    const { s } = await server();
    expect(await s.call(21, "get_context", {}, 1000)).toEqual({ kind: "gone", started: false });
  });

  it("fails pending calls when the panel closes", async () => {
    const { s, port } = await server();
    const p = await FakePanel.welcomed(port, TOKEN);
    const a = s.call(20, "get_context", {}, 5000);
    const b = s.call(20, "run_script", { engine: "uxp", code: "x" }, 5000);
    const cb = await p.next((f) => isCall(f) && f.tool === "run_script");
    p.send({ t: "started", id: cb.id });
    await new Promise((r) => setTimeout(r, 50));
    p.close();
    expect(await a).toEqual({ kind: "gone", started: false });
    expect(await b).toEqual({ kind: "gone", started: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(s.panels()).toEqual([]);
  });

  it(`answers busy past ${MAX_CALLS_PER_LINK} outstanding calls`, async () => {
    const { s, port } = await server();
    track(await FakePanel.welcomed(port, TOKEN));
    const outs = Array.from({ length: MAX_CALLS_PER_LINK }, () =>
      s.call(20, "get_context", {}, 5000),
    );
    expect(await s.call(20, "get_context", {}, 5000)).toEqual({ kind: "busy" });
    outs;
  });

  it(`answers busy past ${MAX_CALLS} outstanding calls in all`, async () => {
    const { s, port } = await server();
    const majors = Array.from({ length: MAX_CALLS / MAX_CALLS_PER_LINK + 1 }, (_, i) => 20 + i);
    for (const major of majors)
      track(await FakePanel.welcomed(port, TOKEN, { ...PANEL_2025, major, year: major + 2005 }));
    for (const major of majors.slice(0, -1))
      for (let i = 0; i < MAX_CALLS_PER_LINK; i++) void s.call(major, "get_context", {}, 5000);
    expect(await s.call(majors.at(-1)!, "get_context", {}, 5000)).toEqual({ kind: "busy" });
  });
});

describe("one link per InDesign major", () => {
  it("a new hello from the same major replaces the old; the old one's late close keeps it", async () => {
    const { s, port } = await server();
    const old = await FakePanel.welcomed(port, TOKEN);
    const pending = s.call(20, "get_context", {}, 5000);
    await old.next(isCall);
    const fresh = track(await FakePanel.welcomed(port, TOKEN));
    expect(await pending).toEqual({ kind: "gone", started: false });
    expect((await old.whenClosed()).reason).toBe("replaced");
    await new Promise((r) => setTimeout(r, 50));
    expect(s.panels()).toHaveLength(1);
    const out = s.call(20, "get_context", {}, 5000);
    const c = await fresh.next(isCall);
    fresh.send({ t: "reply", id: c.id, ok: true, value: "fresh" });
    expect(await out).toMatchObject({ kind: "reply", reply: { value: "fresh" } });
  });

  it("two majors live side by side", async () => {
    const { s, port } = await server();
    track(await FakePanel.welcomed(port, TOKEN));
    track(
      await FakePanel.welcomed(port, TOKEN, {
        ...PANEL_2025,
        year: 2026,
        major: 21,
        appVersion: "21.0",
      }),
    );
    expect(s.panels().map((p) => p.major)).toEqual([20, 21]);
  });
});

describe("keepalive", () => {
  it("pings, and closes a link after two missed pongs", async () => {
    const { s, port } = await server({ pingMs: 60 });
    const p = track(await FakePanel.welcomed(port, TOKEN));
    await p.next((f) => f.t === "ping");
    await p.whenClosed(2000);
    await new Promise((r) => setTimeout(r, 50));
    expect(s.panels()).toEqual([]);
  });

  it("keeps a link that answers its pings", async () => {
    const { s, port } = await server({ pingMs: 40 });
    const p = track(await FakePanel.welcomed(port, TOKEN));
    for (let i = 0; i < 5; i++) {
      await p.next((f) => f.t === "ping");
      p.send({ t: "pong" });
    }
    expect(p.closed).toBeNull();
    expect(s.panels()).toHaveLength(1);
  });
});

/** While the helper is idle, no panel links. */
describe("accepting panels", () => {
  const idle = { code: 1000, reason: IDLE_REASON };

  it("refuses every panel when started not accepting, and welcomes once accepting", async () => {
    const { s, port, changes } = await server({ accepting: false });
    expect(s.isAccepting).toBe(false);
    const p = track(await FakePanel.open(port));
    p.send(hello(TOKEN));
    expect(await p.whenClosed()).toEqual(idle);
    expect(s.panels()).toEqual([]);
    expect(changes()).toBe(0);
    s.setAccepting(true);
    track(await FakePanel.welcomed(port, TOKEN));
    expect(s.panels()).toHaveLength(1);
    expect(changes()).toBe(1);
  });

  it("off closes a welcomed panel, fails its pending call as gone, and reports the change", async () => {
    const { s, port, changes } = await server();
    const p = track(await FakePanel.welcomed(port, TOKEN));
    const pending = s.call(20, "get_context", {}, 5000);
    await p.next(isCall);
    s.setAccepting(false);
    expect(await pending).toEqual({ kind: "gone", started: false });
    expect(s.panels()).toEqual([]);
    expect(changes()).toBe(2);
    expect(await p.whenClosed()).toEqual(idle);
    await new Promise((r) => setTimeout(r, 50));
    expect(changes()).toBe(2);
  });

  it("off closes a socket not yet welcomed, so a late hello links nothing", async () => {
    const { s, port, changes } = await server();
    const p = track(await FakePanel.open(port));
    s.setAccepting(false);
    p.send(hello(TOKEN));
    expect(await p.whenClosed()).toEqual(idle);
    expect(s.panels()).toEqual([]);
    expect(changes()).toBe(0);
  });

  it("off with no panel reports no change, and calls are gone", async () => {
    const { s, changes } = await server();
    s.setAccepting(false);
    s.setAccepting(false);
    expect(changes()).toBe(0);
    expect(await s.call(20, "get_context", {}, 1000)).toEqual({ kind: "gone", started: false });
  });
});
