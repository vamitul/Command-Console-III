import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import {
  CLOSE_AUTH,
  CLOSE_PROTOCOL,
  HELLO_TIMEOUT_MS,
  helperProof,
  LINK_PROTOCOL,
  MAX_PAYLOAD_BYTES,
  panelProof,
  PING_MS,
  parseFrame,
  sameHex,
  type AgentTool,
  type CallFrame,
  type PanelInfo,
  type ReplyFrame,
  type WelcomeFrame,
} from "../../types/agent-link";

/**
 * A WebSocket server on 127.0.0.1 for the panel's webview. The panel's hello and
 * the helper's welcome each prove that the sender has the pairing file's token, without sending it.
 * There is one link for each InDesign major version.
 */

export const MAX_CALLS_PER_LINK = 8;
export const MAX_CALLS = 32;
/** The webview's own origin, and the only one accepted outside tests. */
export const PANEL_ORIGIN = "file://";

export function rawText(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  return data.toString("utf8");
}

/** `started` says whether the panel had begun the run. */
export type CallOutcome =
  | { kind: "reply"; reply: ReplyFrame }
  | { kind: "timeout"; started: boolean }
  | { kind: "gone"; started: boolean }
  | { kind: "cancelled"; started: boolean }
  | { kind: "busy" };

export interface PanelLink {
  major: number;
  panel: PanelInfo;
}

interface Pending {
  started: boolean;
  timer: ReturnType<typeof setTimeout>;
  resolve: (o: CallOutcome) => void;
}

/** Each connection has its own pending calls, so a replacement never inherits them. */
class Connection {
  readonly pending = new Map<number, Pending>();
  nextId = 1;
  missedPongs = 0;
  constructor(
    readonly ws: WebSocket,
    readonly panel: PanelInfo,
  ) {}

  failAll(): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ kind: "gone", started: p.started });
    }
    this.pending.clear();
  }
}

export interface LinkOptions {
  token: string;
  helperId: string;
  client: () => string;
  /** One more accepted origin, for the browser harness only (CC3_MCP_TEST_ORIGIN). */
  testOrigin?: string;
  helloTimeoutMs?: number;
  pingMs?: number;
  onChange?: () => void;
  accepting?: boolean;
}

export const IDLE_REASON = "idle";

export class LinkServer {
  private wss: WebSocketServer | null = null;
  private readonly links = new Map<number, Connection>();
  private readonly sockets = new Set<WebSocket>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  /** The nonces already used, so that a replayed hello is refused. */
  private readonly nonces = new Set<string>();
  private accepting: boolean;

  constructor(private readonly opts: LinkOptions) {
    this.accepting = opts.accepting ?? true;
  }

  get isAccepting(): boolean {
    return this.accepting;
  }

  /**
   * Turning it off closes every socket, welcomed or not, and refuses new ones. Pending calls end as
   * `gone`.
   */
  setAccepting(on: boolean): void {
    this.accepting = on;
    if (on) return;
    const had = this.links.size > 0;
    for (const c of this.links.values()) c.failAll();
    this.links.clear();
    for (const ws of this.sockets) ws.close(1000, IDLE_REASON);
    if (had) this.opts.onChange?.();
  }

  async start(): Promise<number> {
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0, maxPayload: MAX_PAYLOAD_BYTES });
    this.wss = wss;
    wss.on("connection", (ws, req) => this.accept(ws, req));
    wss.on("error", (e) => console.error(`[cc3-mcp] link server: ${String(e)}`));
    await new Promise<void>((resolve, reject) => {
      wss.once("listening", resolve);
      wss.once("error", reject);
    });
    const pingMs = this.opts.pingMs ?? PING_MS;
    this.pingTimer = setInterval(() => this.pingAll(), pingMs);
    this.pingTimer.unref();
    return (wss.address() as AddressInfo).port;
  }

  panels(): PanelLink[] {
    return [...this.links.entries()]
      .map(([major, c]) => ({ major, panel: c.panel }))
      .sort((a, b) => a.major - b.major);
  }

  async waitForPanel(ms: number): Promise<boolean> {
    const end = Date.now() + ms;
    while (this.links.size === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    return this.links.size > 0;
  }

  /** Never rejects. Aborting `signal`, the MCP request's, cancels the call in the panel too. */
  call(
    major: number,
    tool: AgentTool,
    args: CallFrame["args"],
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<CallOutcome> {
    if (signal?.aborted) return Promise.resolve({ kind: "cancelled", started: false });
    const c = this.links.get(major);
    if (c === undefined) return Promise.resolve({ kind: "gone", started: false });
    let total = 0;
    for (const l of this.links.values()) total += l.pending.size;
    if (c.pending.size >= MAX_CALLS_PER_LINK || total >= MAX_CALLS)
      return Promise.resolve({ kind: "busy" });
    const id = c.nextId++;
    return new Promise<CallOutcome>((resolve) => {
      const end = (outcome: (started: boolean) => CallOutcome) => {
        const p = c.pending.get(id);
        if (p === undefined) return;
        c.pending.delete(id);
        clearTimeout(p.timer);
        signal?.removeEventListener("abort", onAbort);
        this.send(c.ws, { t: "cancel", id });
        resolve(outcome(p.started));
      };
      const onAbort = () => end((started) => ({ kind: "cancelled", started }));
      const timer = setTimeout(() => end((started) => ({ kind: "timeout", started })), timeoutMs);
      signal?.addEventListener("abort", onAbort, { once: true });
      c.pending.set(id, {
        started: false,
        timer,
        resolve: (o) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(o);
        },
      });
      this.send(c.ws, { t: "call", id, tool, args, deadline: Date.now() + timeoutMs } as CallFrame);
    });
  }

  async close(): Promise<void> {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.pingTimer = null;
    for (const c of this.links.values()) c.failAll();
    this.links.clear();
    for (const ws of this.sockets) ws.terminate();
    this.sockets.clear();
    const wss = this.wss;
    this.wss = null;
    if (wss !== null) await new Promise<void>((r) => wss.close(() => r()));
  }

  private accept(ws: WebSocket, req: IncomingMessage): void {
    this.sockets.add(ws);
    ws.on("error", () => ws.terminate());
    // Registered before the checks below, so that a refused socket leaves the set too.
    ws.on("close", () => this.sockets.delete(ws));
    const origin = req.headers.origin;
    const allowed =
      origin === PANEL_ORIGIN ||
      (this.opts.testOrigin !== undefined && origin === this.opts.testOrigin);
    if (!allowed) {
      ws.close(CLOSE_AUTH, "origin not allowed");
      return;
    }
    if (!this.accepting) {
      ws.close(1000, IDLE_REASON);
      return;
    }
    let conn: Connection | null = null;
    const hello = setTimeout(() => {
      if (conn === null) ws.close(CLOSE_AUTH, "no hello");
    }, this.opts.helloTimeoutMs ?? HELLO_TIMEOUT_MS);

    ws.on("message", (data, isBinary) => {
      // A closing socket can still deliver a buffered frame, such as a late hello.
      if (ws.readyState !== ws.OPEN) return;
      const frame = isBinary ? null : parseFrame(rawText(data));
      if (frame === null) return;
      if (conn === null) {
        if (frame.t !== "hello") return;
        clearTimeout(hello);
        // The helper went idle after this socket opened.
        if (!this.accepting) {
          ws.close(1000, IDLE_REASON);
          return;
        }
        if (
          this.nonces.has(frame.nonce) ||
          !sameHex(frame.proof, panelProof(this.opts.token, frame.nonce))
        ) {
          ws.close(CLOSE_AUTH, "bad token");
          return;
        }
        this.nonces.add(frame.nonce);
        if (frame.protocol !== LINK_PROTOCOL) {
          ws.close(
            CLOSE_PROTOCOL,
            `the helper speaks link protocol ${LINK_PROTOCOL}, the panel ${frame.protocol}`,
          );
          return;
        }
        conn = new Connection(ws, frame.panel);
        const old = this.links.get(frame.panel.major);
        this.links.set(frame.panel.major, conn);
        // After a panel reload, the old panel's socket may still be open.
        if (old !== undefined) {
          old.failAll();
          old.ws.close(1000, "replaced");
        }
        const welcome: WelcomeFrame = {
          t: "welcome",
          protocol: LINK_PROTOCOL,
          helperId: this.opts.helperId,
          client: this.opts.client(),
          proof: helperProof(this.opts.token, frame.nonce),
        };
        this.send(ws, welcome);
        this.opts.onChange?.();
        return;
      }
      this.receive(conn, frame);
    });

    ws.on("close", () => {
      clearTimeout(hello);
      if (conn === null) return;
      conn.failAll();
      // A replacement may hold the slot by now.
      if (this.links.get(conn.panel.major) === conn) {
        this.links.delete(conn.panel.major);
        this.opts.onChange?.();
      }
    });
  }

  private receive(c: Connection, frame: NonNullable<ReturnType<typeof parseFrame>>): void {
    switch (frame.t) {
      case "started": {
        const p = c.pending.get(frame.id);
        if (p !== undefined) p.started = true;
        return;
      }
      case "reply": {
        const p = c.pending.get(frame.id);
        if (p === undefined) return; // too late: it timed out or was cancelled
        c.pending.delete(frame.id);
        clearTimeout(p.timer);
        p.resolve({ kind: "reply", reply: frame });
        return;
      }
      case "ping":
        this.send(c.ws, { t: "pong" });
        return;
      case "pong":
        c.missedPongs = 0;
        return;
      default:
        return; // only the panel receives the other frames
    }
  }

  private pingAll(): void {
    for (const c of this.links.values()) {
      if (c.missedPongs >= 2) {
        c.ws.terminate();
        continue;
      }
      c.missedPongs++;
      this.send(c.ws, { t: "ping" });
    }
  }

  private send(ws: WebSocket, frame: object): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(frame));
  }
}
