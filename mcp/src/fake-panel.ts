import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";
import { rawText } from "./link";
import {
  isHelperAnnouncement,
  LINK_PROTOCOL,
  newNonce,
  panelProof,
  parseFrame,
  type CallFrame,
  type Frame,
  type HelperAnnouncement,
  type PanelInfo,
} from "../../types/agent-link";

export function hello(token: string, panel: PanelInfo = PANEL_2025, nonce = newNonce()) {
  return { t: "hello", protocol: LINK_PROTOCOL, nonce, proof: panelProof(token, nonce), panel };
}

export const PANEL_2025: PanelInfo = {
  year: 2025,
  appVersion: "20.5.0.48",
  major: 20,
  cc3Version: "1.0.0",
};

/** Stands in for the webview's end of the link, in tests only. */
export class FakePanel {
  readonly frames: Frame[] = [];
  readonly raw: string[] = [];
  closed: { code: number; reason: string } | null = null;
  private waiters: (() => void)[] = [];

  private constructor(readonly ws: WebSocket) {
    ws.on("message", (data) => {
      const s = rawText(data);
      this.raw.push(s);
      const f = parseFrame(s);
      if (f !== null) this.frames.push(f);
      this.wake();
    });
    ws.on("close", (code, reason) => {
      this.closed = { code, reason: reason.toString() };
      this.wake();
    });
    ws.on("error", () => undefined);
  }

  static async open(port: number, origin = "file://"): Promise<FakePanel> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin });
    const p = new FakePanel(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    return p;
  }

  static async welcomed(
    port: number,
    token: string,
    panel: PanelInfo = PANEL_2025,
  ): Promise<FakePanel> {
    const p = await FakePanel.open(port);
    p.send(hello(token, panel));
    await p.next((f) => f.t === "welcome");
    return p;
  }

  send(frame: object | string): void {
    this.ws.send(typeof frame === "string" ? frame : JSON.stringify(frame));
  }

  async next<F extends Frame>(match: (f: Frame) => f is F, ms?: number): Promise<F>;
  async next(match: (f: Frame) => boolean, ms?: number): Promise<Frame>;
  async next(match: (f: Frame) => boolean, ms = 3000): Promise<Frame> {
    const end = Date.now() + ms;
    for (;;) {
      const i = this.frames.findIndex(match);
      if (i >= 0) return this.frames.splice(i, 1)[0]!;
      if (this.closed !== null) throw new Error(`closed ${this.closed.code} ${this.closed.reason}`);
      const left = end - Date.now();
      if (left <= 0) throw new Error("no matching frame");
      await new Promise<void>((r) => {
        const t = setTimeout(r, left);
        this.waiters.push(() => {
          clearTimeout(t);
          r();
        });
      });
    }
  }

  async whenClosed(ms = 5000): Promise<{ code: number; reason: string }> {
    const end = Date.now() + ms;
    while (this.closed === null && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    if (this.closed === null) throw new Error("still open");
    return this.closed;
  }

  close(): void {
    this.ws.close();
  }

  private wake(): void {
    for (const w of this.waiters.splice(0)) w();
  }
}

export type Answer = (c: CallFrame) => Promise<object | null> | object | null;

const defaultAnswer: Answer = (c) =>
  c.tool === "run_script"
    ? { ok: true, value: { ok: true, value: c.args.code.length } }
    : { ok: true, value: { documents: [] } };

/**
 * Stands in for the host's scanner as well. Every `scanMs` it reads the pairing files,
 * links to each helper listed and drops a link whose file is gone.
 */
export class ScanningPanel {
  /** The status bar's agent count, each time it changed. */
  readonly counts: number[] = [];
  private readonly links = new Map<string, { panel: FakePanel | null; busy: boolean }>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly agentsDir: string,
    private readonly answer: Answer = defaultAnswer,
    private readonly info: PanelInfo = PANEL_2025,
    private readonly scanMs = 100,
  ) {}

  start(): this {
    this.timer = setInterval(() => this.scan(), this.scanMs);
    this.scan();
    return this;
  }

  get count(): number {
    let n = 0;
    for (const l of this.links.values()) if (l.panel !== null && l.panel.closed === null) n++;
    return n;
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const l of this.links.values()) l.panel?.close();
    this.links.clear();
  }

  private record(): void {
    const n = this.count;
    if (this.counts[this.counts.length - 1] !== n) this.counts.push(n);
  }

  private scan(): void {
    const listed = new Map<string, HelperAnnouncement>();
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.agentsDir).filter((n) => n.endsWith(".json"));
    } catch {
      // no folder yet
    }
    for (const n of names) {
      try {
        const a: unknown = JSON.parse(fs.readFileSync(path.join(this.agentsDir, n), "utf8"));
        if (isHelperAnnouncement(a)) listed.set(a.helperId, a);
      } catch {
        // being written
      }
    }
    for (const [id, l] of this.links)
      if (!listed.has(id)) {
        l.panel?.close();
        this.links.delete(id);
      }
    for (const [id, a] of listed) {
      const l = this.links.get(id) ?? { panel: null, busy: false };
      this.links.set(id, l);
      if (l.busy || (l.panel !== null && l.panel.closed === null)) continue;
      l.busy = true;
      FakePanel.welcomed(a.port, a.token, this.info).then(
        (p) => {
          l.busy = false;
          if (this.links.get(id) !== l) return p.close();
          l.panel = p;
          this.record();
          void this.serve(p);
        },
        () => {
          l.busy = false; // refused: the next scan tries again
        },
      );
    }
    this.record();
  }

  private async serve(p: FakePanel): Promise<void> {
    for (;;) {
      const c = await p.next((f): f is CallFrame => f.t === "call", 60_000).catch(() => null);
      if (c === null) {
        this.record();
        return;
      }
      p.send({ t: "started", id: c.id });
      // Not awaited, so that a slow call does not hold up the next.
      void Promise.resolve(this.answer(c)).then((reply) => {
        if (reply !== null && p.closed === null) p.send({ t: "reply", id: c.id, ...reply });
      });
    }
  }
}
