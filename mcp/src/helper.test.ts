import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough, type Readable, type Writable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ReadBuffer, serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { CallFrame } from "../../types/agent-link";
import { FakePanel, hello, ScanningPanel, type Answer } from "./fake-panel";
import { SHUTDOWN_MS, startHelper, type Helper } from "./helper";
import { IDLE_REASON } from "./link";
import { pendingCount, removeLater, STALE_TEMP_MS } from "./temp";

/**
 * However the helper ends, none of its pairing files may stay. e2e.test.ts covers the
 * built CLI's end when its stdin closes.
 */

const temps: string[] = [];
const helpers: Helper[] = [];
const scanners: ScanningPanel[] = [];
const fakes: FakePanel[] = [];
afterEach(async () => {
  for (const p of scanners.splice(0)) p.stop();
  for (const p of fakes.splice(0)) p.close();
  for (const h of helpers.splice(0)) await h.shutdown("test end");
  for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function start(
  tmpdir?: string,
  idleMs?: number,
  streams?: { stdin: Readable; stdout: Writable },
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc3-mcp-helper-"));
  temps.push(root);
  fs.mkdirSync(path.join(root, "Version 20"));
  const exit = vi.fn();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const h = await startHelper({
    version: "0.0.0",
    root,
    platform: process.platform,
    tmpdir,
    stdin: streams?.stdin ?? new PassThrough(),
    stdout: streams?.stdout ?? new PassThrough(),
    exit,
    idleMs,
  });
  helpers.push(h);
  const agents = path.join(root, "Version 20", "agents");
  return { h, exit, agents };
}

const jsonFiles = (dir: string) =>
  fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith(".json")) : [];

describe("startHelper", () => {
  it("announces itself once woken, and a process exit removes the file", async () => {
    const { h, agents } = await start();
    expect(jsonFiles(agents)).toEqual([]);
    h.presence.enter();
    expect(fs.readdirSync(agents)).toHaveLength(1);
    process.emit("exit", 0);
    expect(fs.readdirSync(agents)).toEqual([]);
  });

  it("shutdown removes the file, exits once, and leaves no exit hook behind", async () => {
    const before = process.listenerCount("exit");
    const { h, exit, agents } = await start();
    h.presence.enter();
    expect(jsonFiles(agents)).toHaveLength(1);
    expect(process.listenerCount("exit")).toBe(before + 1);
    await Promise.all([h.shutdown("a"), h.shutdown("b")]);
    expect(exit).toHaveBeenCalledOnce();
    expect(fs.readdirSync(agents)).toEqual([]);
    expect(process.listenerCount("exit")).toBe(before);
  });

  it("a shutdown whose closing hangs exits once after SHUTDOWN_MS", async () => {
    const { h, exit } = await start();
    h.link.close = () => new Promise<void>(() => {});
    const t0 = Date.now();
    await h.shutdown("hang");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(SHUTDOWN_MS - 50);
    expect(exit).toHaveBeenCalledOnce();
  });

  it("a shutdown that closes in time exits at once (negative)", async () => {
    const { h, exit } = await start();
    const t0 = Date.now();
    await h.shutdown("quick");
    expect(Date.now() - t0).toBeLessThan(SHUTDOWN_MS);
    expect(exit).toHaveBeenCalledOnce();
  });

  it("stdin ending is a shutdown", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc3-mcp-helper-"));
    temps.push(root);
    fs.mkdirSync(path.join(root, "Version 20"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const stdin = new PassThrough();
    const exit = vi.fn();
    await startHelper({ version: "0", root, stdin, stdout: new PassThrough(), exit });
    stdin.end();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(fs.readdirSync(path.join(root, "Version 20", "agents"))).toEqual([]);
  });

  it("refuses a platform CC3 does not run on, writing nothing", async () => {
    await expect(
      startHelper({ version: "0", platform: "linux", stdin: new PassThrough() }),
    ).rejects.toThrow(/does not run on linux/);
  });
});

/** They are removed at shutdown, and swept at start. */
describe("the helper's temp files", () => {
  const uuid = () => crypto.randomUUID();
  const scratch = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "cc3-mcp-tmp-"));
    temps.push(d);
    return d;
  };
  const touch = (file: string, ageMs = 0) => {
    fs.writeFileSync(file, "x");
    const t = new Date(Date.now() - ageMs);
    fs.utimesSync(file, t, t);
  };

  it("removes a late file still pending when it shuts down", async () => {
    const dir = scratch();
    const { h } = await start(dir);
    const file = path.join(dir, `cc3-render-${uuid()}.png`);
    touch(file);
    removeLater(file);
    await h.shutdown("test");
    expect(fs.existsSync(file)).toBe(false);
    expect(pendingCount()).toBe(0);
  });

  it("does not throw at shutdown when a late file is already gone", async () => {
    const dir = scratch();
    const { h } = await start(dir);
    removeLater(path.join(dir, `cc3-render-${uuid()}.png`));
    await expect(h.shutdown("test")).resolves.toBeUndefined();
  });

  it("does not throw at shutdown when a late file cannot be removed", async () => {
    const dir = scratch();
    const { h } = await start(dir);
    const file = path.join(dir, `cc3-sandbox-${uuid()}.indd`);
    touch(file);
    removeLater(file);
    vi.spyOn(fs, "rmSync").mockImplementation(() => {
      throw new Error("locked");
    });
    await expect(h.shutdown("test")).resolves.toBeUndefined();
    vi.restoreAllMocks();
    expect(pendingCount()).toBe(0);
  });

  it("removes the entry when its timer fires, and the file with it", () => {
    vi.useFakeTimers();
    try {
      const dir = scratch();
      const file = path.join(dir, `cc3-render-${uuid()}.png`);
      touch(file);
      removeLater(file);
      expect(pendingCount()).toBe(1);
      vi.advanceTimersByTime(5 * 60_000 + 1);
      expect(pendingCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sweeps old matching files at start, and only those", async () => {
    const dir = scratch();
    const old = STALE_TEMP_MS + 60_000;
    const gone = [
      `cc3-render-${uuid()}.png`,
      `cc3-sandbox-${uuid()}.indd`,
      `cc3-sandbox-${uuid()}.png`,
      `cc3-screenshot-${uuid()}.png`,
    ];
    const kept = [
      `cc3-foo.png`,
      `cc3-render-notauuid.png`,
      `other-render-${uuid()}.png`,
      `cc3-render-${uuid()}.txt`,
      `cc3-other-${uuid()}.png`,
      `cc3-render-${uuid()}.png.bak`,
    ];
    for (const n of [...gone, ...kept]) touch(path.join(dir, n), old);
    const fresh = `cc3-render-${uuid()}.png`;
    touch(path.join(dir, fresh), 60_000);
    await start(dir);
    for (const n of gone) expect(fs.existsSync(path.join(dir, n)), n).toBe(false);
    for (const n of [...kept, fresh]) expect(fs.existsSync(path.join(dir, n)), n).toBe(true);
  });

  it("starts and shuts down when the temp folder is missing", async () => {
    const dir = path.join(scratch(), "absent");
    const { h } = await start(dir);
    await expect(h.shutdown("test")).resolves.toBeUndefined();
  });
});

class StreamTransport implements Transport {
  onmessage?: (m: JSONRPCMessage) => void;
  onclose?: () => void;
  onerror?: (e: Error) => void;
  private readonly buf = new ReadBuffer();
  constructor(
    private readonly input: Readable,
    private readonly output: Writable,
  ) {}
  async start(): Promise<void> {
    this.input.on("data", (chunk: Buffer) => {
      this.buf.append(chunk);
      for (let m = this.buf.readMessage(); m !== null; m = this.buf.readMessage())
        this.onmessage?.(m);
    });
  }
  async send(m: JSONRPCMessage): Promise<void> {
    this.output.write(serializeMessage(m));
  }
  async close(): Promise<void> {
    this.onclose?.();
  }
}

const IDLE = 300;
const clients: Client[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close().catch(() => undefined);
});

async function linked(answer?: Answer) {
  const toHelper = new PassThrough();
  const fromHelper = new PassThrough();
  const { h, agents } = await start(undefined, IDLE, { stdin: toHelper, stdout: fromHelper });
  const client = new Client({ name: "t141-client", version: "1.0.0" });
  clients.push(client);
  await client.connect(new StreamTransport(fromHelper, toHelper));
  const panel = new ScanningPanel(agents, answer).start();
  scanners.push(panel);
  const run = async (code = "12345") => {
    const r = await client.callTool({ name: "run_script", arguments: { engine: "uxp", code } });
    return { isError: r.isError, text: (r.content as { text: string }[])[0]!.text };
  };
  return { h, agents, client, panel, run };
}

async function until(test: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const answered = (value: unknown) => ({
  isError: undefined,
  text: JSON.stringify({ ok: true, value }, null, 2),
});

/** It exists only while the helper's tools are in use. */
describe("the helper's link to the panel, on demand", () => {
  it("is never announced while unused, so no panel links or counts it", async () => {
    const { h, agents, client, panel } = await linked();
    await client.listTools();
    await client.callTool({ name: "check_extendscript", arguments: { code: "1" } });
    await client.callTool({ name: "read_guide", arguments: {} });
    await pause(IDLE * 2);
    expect(jsonFiles(agents)).toEqual([]);
    expect(panel.counts).toEqual([0]);
    expect(h.presence.isAwake).toBe(false);
    // A panel that knows the port anyway is refused before its hello is read.
    const p = await FakePanel.open(h.port);
    fakes.push(p);
    p.send(hello("00".repeat(32)));
    expect(await p.whenClosed()).toEqual({ code: 1000, reason: IDLE_REASON });
    expect(h.link.panels()).toEqual([]);
  });

  it("links on a call, the first call answering; unlinks when idle; the next call relinks", async () => {
    const { h, agents, panel, run } = await linked();
    expect(await run()).toEqual(answered(5));
    expect(panel.counts).toEqual([0, 1]);
    expect(jsonFiles(agents)).toHaveLength(1);
    await until(() => panel.count === 0);
    expect(h.presence.isAwake).toBe(false);
    expect(jsonFiles(agents)).toEqual([]);
    expect(panel.counts).toEqual([0, 1, 0]);
    expect(await run("1")).toEqual(answered(1));
    expect(panel.counts).toEqual([0, 1, 0, 1]);
  });

  // The slow call is held until the test has looked. A fixed time could run out on a loaded machine
  // (CC3-T134).
  it("stays linked while a call outlasts the idle time", async () => {
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    const answer: Answer = async () => {
      await held;
      return { ok: true, value: { ok: true, value: "slow" } };
    };
    const { h, panel, run } = await linked(answer);
    const slow = run();
    await until(() => panel.count === 1);
    await pause(IDLE * 3);
    expect(h.presence.isAwake).toBe(true);
    expect(panel.counts).toEqual([0, 1]);
    release();
    expect(await slow).toEqual(answered("slow"));
  });

  it("answers a call made the moment the helper unlinks", async () => {
    const { h, run } = await linked();
    await run();
    await until(() => !h.presence.isAwake);
    // The panel has not scanned since the file went, and its old link is still closing.
    expect(await run("12")).toEqual(answered(2));
    expect(h.presence.isAwake).toBe(true);
  });

  it("answers concurrent calls, and unlinks only after the last ends", async () => {
    const calls: CallFrame[] = [];
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    const answer: Answer = async (c) => {
      calls.push(c);
      if (c.tool === "run_script" && c.args.code === "slow") await held;
      return { ok: true, value: { ok: true, value: 0 } };
    };
    const { h, run } = await linked(answer);
    const slow = run("slow");
    await run("fast");
    await pause(IDLE * 2);
    expect(h.presence.isAwake).toBe(true);
    release();
    expect(await slow).toEqual(answered(0));
    expect(calls).toHaveLength(2);
    await until(() => !h.presence.isAwake);
  });

  it("refuses a panel that restarts while it is idle, and links to it at the next call", async () => {
    const { h, agents, panel, run } = await linked();
    await run();
    const a = JSON.parse(fs.readFileSync(path.join(agents, jsonFiles(agents)[0]!), "utf8")) as {
      token: string;
    };
    await until(() => !h.presence.isAwake);
    panel.stop();
    const again = new ScanningPanel(agents).start();
    scanners.push(again);
    // The restarted panel finds nothing to link to, and a hello with the old token is refused.
    const stale = await FakePanel.open(h.port);
    fakes.push(stale);
    stale.send(hello(a.token));
    expect(await stale.whenClosed()).toEqual({ code: 1000, reason: IDLE_REASON });
    await pause(300);
    expect(again.counts).toEqual([0]);
    expect(await run("123")).toEqual(answered(3));
    expect(again.counts).toEqual([0, 1]);
  });

  it("says no panel when none links after waking, and still unlinks when idle", async () => {
    const { h, agents, panel, run } = await linked();
    panel.stop();
    const t = Date.now();
    const r = await run();
    expect(Date.now() - t).toBeGreaterThan(3000);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/No Command Console III panel/);
    await until(() => !h.presence.isAwake);
    expect(jsonFiles(agents)).toEqual([]);
  }, 15_000);
});
