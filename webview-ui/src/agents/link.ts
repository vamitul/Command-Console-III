import {
  cleanClient,
  errorReply,
  HELLO_TIMEOUT_MS,
  helperProof,
  LINK_PROTOCOL,
  newNonce,
  panelProof,
  parseFrame,
  PING_MS,
  replyText,
  sameHex,
  type AgentEngine,
  type AgentErrorCode,
  type Frame,
  type HighlightArgs,
  type HistoryArgs,
  type InspectArgs,
  type LookupArgs,
  type OutlineArgs,
  type PanelInfo,
  type RenderArgs,
  type SandboxArgs,
  type WaitArgs,
} from "../../../types/agent-link";
import type { AgentHelper, AgentHelpers } from "../../../types/messages";

/**
 * One WebSocket per helper the host lists. The page opens it, because the host's own WebSocket
 * never opens.
 *
 * Each call gets a `callId` of the panel's own, because two helpers can use the same wire id. A
 * call that has not started is dropped when its socket closes, when the helper cancels it or once
 * its deadline passes. A started one runs to the end. If its socket is gone by then, the reply is
 * lost.
 */

function pickSandbox(sb: SandboxArgs): SandboxArgs {
  const out: SandboxArgs = { path: sb.path };
  if (sb.document !== undefined) out.document = sb.document;
  if (sb.render !== undefined) {
    const { path, page, spread, size } = sb.render;
    out.render = { path, page, spread, size };
  }
  return out;
}

type CallFrame = Extract<Frame, { t: "call" }>;

/** Copies only the fields the tool takes. */
function toAgentCall(frame: CallFrame, callId: string, client: string): AgentCall | null {
  const { deadline } = frame;
  const base = { callId, deadline, client };
  switch (frame.tool) {
    case "run_script":
      return {
        callId,
        tool: "run_script",
        engine: frame.args.engine,
        code: frame.args.code,
        ...(frame.args.sandbox ? { sandbox: pickSandbox(frame.args.sandbox) } : {}),
        deadline,
        client,
      };
    case "get_context":
      return { ...base, tool: "get_context" };
    case "lookup_api": {
      const { query, offset, limit } = frame.args;
      return { ...base, tool: "lookup_api", args: { query, offset, limit } };
    }
    case "inspect": {
      const { target, property, offset, limit } = frame.args;
      return { ...base, tool: "inspect", args: { target, property, offset, limit } };
    }
    case "render": {
      const { path, document, page, spread, size } = frame.args;
      return { ...base, tool: "render", args: { path, document, page, spread, size } };
    }
    case "get_history": {
      const { offset, limit, engine, failed, by } = frame.args;
      return { ...base, tool: "get_history", args: { offset, limit, engine, failed, by } };
    }
    case "highlight": {
      const { target, zoom } = frame.args;
      return { ...base, tool: "highlight", args: { target, zoom } };
    }
    case "outline": {
      const { document, limit } = frame.args;
      return { ...base, tool: "outline", args: { document, limit } };
    }
    case "wait_for_selection":
      return { ...base, tool: "wait_for_selection", args: { timeoutMs: frame.args.timeoutMs } };
    default:
      return null;
  }
}

export const BACKOFF_MIN_MS = 1000;
export const BACKOFF_MAX_MS = 30_000;
/** The helper's own hello timeout plus a margin. */
export const WELCOME_WAIT_MS = HELLO_TIMEOUT_MS + 2000;

export type AgentCall =
  | {
      callId: string;
      tool: "run_script";
      engine: AgentEngine;
      code: string;
      sandbox?: SandboxArgs;
      deadline: number;
      client: string;
    }
  | { callId: string; tool: "get_context"; deadline: number; client: string }
  | { callId: string; tool: "lookup_api"; args: LookupArgs; deadline: number; client: string }
  | { callId: string; tool: "inspect"; args: InspectArgs; deadline: number; client: string }
  | { callId: string; tool: "render"; args: RenderArgs; deadline: number; client: string }
  | { callId: string; tool: "get_history"; args: HistoryArgs; deadline: number; client: string }
  | { callId: string; tool: "highlight"; args: HighlightArgs; deadline: number; client: string }
  | { callId: string; tool: "outline"; args: OutlineArgs; deadline: number; client: string }
  | {
      callId: string;
      tool: "wait_for_selection";
      args: WaitArgs;
      deadline: number;
      client: string;
    };

export interface AgentLinkStatus {
  helperId: string;
  client: string;
}

export interface AgentLinksDeps {
  onCall(call: AgentCall): void;
  onDrop(callId: string): void;
  onStatus(links: AgentLinkStatus[]): void;
  WebSocket?: typeof WebSocket;
  now?: () => number;
}

interface Route {
  link: Link;
  socket: WebSocket;
  wireId: number;
  started: boolean;
}

interface Link {
  helper: AgentHelper;
  socket: WebSocket | null;
  welcomed: boolean;
  backoff: number;
  retry: ReturnType<typeof setTimeout> | null;
  ping: ReturnType<typeof setInterval> | null;
  missedPongs: number;
  /** Runs from the socket's opening until the welcome. */
  welcomeWait: ReturnType<typeof setTimeout> | null;
  /** This connection's hello nonce. The welcome must prove the token against it. */
  nonce: string;
}

export class AgentLinks {
  private readonly links = new Map<string, Link>();
  private readonly routes = new Map<string, Route>();
  private panel: PanelInfo | null = null;
  private lastStatus = "[]";

  constructor(private readonly deps: AgentLinksDeps) {}

  /** `null` or an empty list closes every link. */
  update(list: AgentHelpers | null): void {
    this.panel = list?.panel ?? null;
    const wanted = new Map((list?.helpers ?? []).map((h) => [h.helperId, h]));
    for (const [id, link] of this.links) {
      const next = wanted.get(id);
      if (next === undefined) {
        this.remove(link);
        continue;
      }
      if (next.port !== link.helper.port || next.token !== link.helper.token) {
        // A new port or token means another helper process behind the same id.
        link.helper = next;
        this.disconnect(link);
        this.connect(link);
      } else link.helper = next; // a client-only change keeps the socket and its calls
    }
    for (const [id, helper] of wanted)
      if (!this.links.has(id)) {
        const link: Link = {
          helper,
          socket: null,
          welcomed: false,
          backoff: BACKOFF_MIN_MS,
          retry: null,
          ping: null,
          missedPongs: 0,
          welcomeWait: null,
          nonce: "",
        };
        this.links.set(id, link);
        this.connect(link);
      }
    this.status();
  }

  started(callId: string): void {
    const r = this.routes.get(callId);
    if (r === undefined) return;
    r.started = true;
    this.send(r.socket, JSON.stringify({ t: "started", id: r.wireId }));
  }

  /** Sends TOO_LARGE or FAILED instead when the value cannot be sent (replyText). */
  reply(callId: string, value: unknown): void {
    const r = this.take(callId);
    if (r !== undefined) this.send(r.socket, replyText(r.wireId, value));
  }

  fail(callId: string, code: AgentErrorCode, message: string): void {
    const r = this.take(callId);
    if (r !== undefined) this.send(r.socket, JSON.stringify(errorReply(r.wireId, code, message)));
  }

  alive(callId: string): boolean {
    return this.routes.has(callId);
  }

  dispose(): void {
    this.update(null);
  }

  private take(callId: string): Route | undefined {
    const r = this.routes.get(callId);
    this.routes.delete(callId);
    return r;
  }

  private connect(link: Link): void {
    if (this.panel === null) return;
    const panel = this.panel;
    const WS = this.deps.WebSocket ?? WebSocket;
    let socket: WebSocket;
    try {
      socket = new WS(`ws://127.0.0.1:${link.helper.port}`);
    } catch {
      this.scheduleRetry(link);
      return;
    }
    link.socket = socket;
    link.welcomed = false;
    // The token never crosses the socket. The hello proves that the panel has it, and the welcome
    // must prove that the helper does.
    const nonce = newNonce();
    link.nonce = nonce;
    socket.onopen = () => {
      if (link.socket !== socket) return;
      this.armWelcomeWait(link, socket);
      this.send(
        socket,
        JSON.stringify({
          t: "hello",
          protocol: LINK_PROTOCOL,
          nonce,
          proof: panelProof(link.helper.token, nonce),
          panel,
        }),
      );
    };
    socket.onmessage = (ev: MessageEvent) => {
      if (link.socket !== socket) return;
      const frame = parseFrame(ev.data);
      if (frame !== null) this.receive(link, socket, frame);
    };
    socket.onclose = () => {
      if (link.socket !== socket) return; // replaced or removed already
      this.dropRoutes(socket);
      this.stopPing(link);
      this.clearWelcomeWait(link);
      link.socket = null;
      const was = link.welcomed;
      link.welcomed = false;
      if (was) this.status();
      if (this.links.get(link.helper.helperId) === link) this.scheduleRetry(link);
    };
    socket.onerror = () => undefined; // onclose follows
  }

  private receive(link: Link, socket: WebSocket, frame: Frame): void {
    switch (frame.t) {
      case "welcome":
        if (link.welcomed) return;
        // A wrong proof means that another process has taken a dead helper's port.
        if (!sameHex(frame.proof, helperProof(link.helper.token, link.nonce))) {
          this.drop(link);
          return;
        }
        link.welcomed = true;
        this.clearWelcomeWait(link);
        // The pairing file may have been written before MCP's initialize named the client.
        link.helper = { ...link.helper, client: cleanClient(frame.client) };
        link.backoff = BACKOFF_MIN_MS;
        this.startPing(link, socket);
        this.status();
        return;
      case "ping":
        this.send(socket, JSON.stringify({ t: "pong" }));
        return;
      case "pong":
        link.missedPongs = 0;
        return;
      case "cancel": {
        const callId = this.findRoute(socket, frame.id);
        if (callId === null) return;
        const r = this.routes.get(callId)!;
        if (r.started) return; // a started run goes to the end
        this.routes.delete(callId);
        this.deps.onDrop(callId);
        return;
      }
      case "call":
        this.receiveCall(link, socket, frame);
        return;
      default:
        return; // a frame only the helper receives
    }
  }

  private receiveCall(link: Link, socket: WebSocket, frame: CallFrame): void {
    if (!link.welcomed) return;
    // The first call keeps a wire id that is still in use on this socket.
    if (this.findRoute(socket, frame.id) !== null) return;
    const now = (this.deps.now ?? Date.now)();
    if (frame.deadline <= now) return; // the helper has given up on it already
    const callId = crypto.randomUUID();
    this.routes.set(callId, { link, socket, wireId: frame.id, started: false });
    const call = toAgentCall(frame, callId, link.helper.client);
    if (call !== null) this.deps.onCall(call);
  }

  private findRoute(socket: WebSocket, wireId: number): string | null {
    for (const [callId, r] of this.routes)
      if (r.socket === socket && r.wireId === wireId) return callId;
    return null;
  }

  /**
   * Drops the calls that have not started. The started ones run on, but their replies have nowhere
   * to go.
   */
  private dropRoutes(socket: WebSocket): void {
    for (const [callId, r] of this.routes)
      if (r.socket === socket) {
        this.routes.delete(callId);
        if (!r.started) this.deps.onDrop(callId);
      }
  }

  private disconnect(link: Link): void {
    if (link.retry !== null) clearTimeout(link.retry);
    link.retry = null;
    this.stopPing(link);
    this.clearWelcomeWait(link);
    const socket = link.socket;
    link.socket = null;
    link.welcomed = false;
    if (socket !== null) {
      this.dropRoutes(socket);
      try {
        socket.close();
      } catch {
        // already closing
      }
    }
  }

  /** Closes the socket now and retries later, while the helper is still listed. */
  private drop(link: Link): void {
    this.disconnect(link);
    this.status();
    if (this.links.get(link.helper.helperId) === link) this.scheduleRetry(link);
  }

  private remove(link: Link): void {
    this.links.delete(link.helper.helperId);
    this.disconnect(link);
  }

  private scheduleRetry(link: Link): void {
    if (link.retry !== null) return;
    const delay = link.backoff;
    link.backoff = Math.min(link.backoff * 2, BACKOFF_MAX_MS);
    link.retry = setTimeout(() => {
      link.retry = null;
      if (this.links.get(link.helper.helperId) === link && link.socket === null) this.connect(link);
    }, delay);
  }

  private startPing(link: Link, socket: WebSocket): void {
    this.stopPing(link);
    link.missedPongs = 0;
    link.ping = setInterval(() => {
      if (link.missedPongs >= 2) {
        // Drop it now: closing a dead socket can hang.
        if (link.socket === socket) this.drop(link);
        return;
      }
      link.missedPongs++;
      this.send(socket, JSON.stringify({ t: "ping" }));
    }, PING_MS);
  }

  /** Without this, a socket that opens but never answers the hello would be waited on forever. */
  private armWelcomeWait(link: Link, socket: WebSocket): void {
    this.clearWelcomeWait(link);
    link.welcomeWait = setTimeout(() => {
      link.welcomeWait = null;
      if (link.socket === socket && !link.welcomed) this.drop(link);
    }, WELCOME_WAIT_MS);
  }

  private clearWelcomeWait(link: Link): void {
    if (link.welcomeWait !== null) clearTimeout(link.welcomeWait);
    link.welcomeWait = null;
  }

  private stopPing(link: Link): void {
    if (link.ping !== null) clearInterval(link.ping);
    link.ping = null;
  }

  private status(): void {
    const links = [...this.links.values()]
      .filter((l) => l.welcomed)
      .map((l) => ({ helperId: l.helper.helperId, client: l.helper.client }));
    const key = JSON.stringify(links);
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    this.deps.onStatus(links);
  }

  private send(socket: WebSocket, text: string): void {
    try {
      if (socket.readyState === 1) socket.send(text);
    } catch {
      // closing: onclose handles it
    }
  }
}
