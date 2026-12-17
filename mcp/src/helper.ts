import { randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AGENTS_FOLDER, HEARTBEAT_MS } from "../../types/agent-link";
import { dataRoot, listTargets } from "./folders";
import { LinkServer } from "./link";
import { Announcer, sweep } from "./pairing";
import { Presence } from "./presence";
import { removePending, sweepTemp } from "./temp";
import { createServer } from "./tools";

/**
 * The helper starts idle: no panel can find it or link to it until a tool needs the panel
 * (CC3-T141).
 */

/** How often to look for version folders that CC3 created after the helper started. */
export const RESCAN_MS = 5000;

/** The process exits after this long even if closing hangs. */
export const SHUTDOWN_MS = 2000;

export interface HelperOptions {
  version: string;
  years?: readonly number[];
  /** Tests set it, with `CC3_MCP_DATA_ROOT`. */
  root?: string;
  platform?: string;
  tmpdir?: string;
  /** One more accepted origin, for the browser harness (`CC3_MCP_TEST_ORIGIN`). */
  testOrigin?: string;
  stdin?: Readable;
  stdout?: Writable;
  exit?: (code: number) => void;
  idleMs?: number;
}

export interface Helper {
  port: number;
  helperId: string;
  announcer: Announcer;
  link: LinkServer;
  presence: Presence;
  shutdown: (why: string) => Promise<void>;
}

export async function startHelper(o: HelperOptions): Promise<Helper> {
  const platform = o.platform ?? process.platform;
  const root = o.root ?? dataRoot(os.homedir(), platform);
  if (root === null) throw new Error(`Command Console III does not run on ${platform}`);

  const tmpdir = o.tmpdir ?? os.tmpdir();
  const swept = sweepTemp(tmpdir);
  if (swept.length > 0) console.error(`[cc3-mcp] removed ${swept.length} stale temp files`);

  const helperId = randomUUID();
  const token = randomBytes(32).toString("hex");
  const startedAt = Date.now();
  let announcer: Announcer | null = null;
  const link = new LinkServer({
    token,
    helperId,
    client: () => announcer?.clientName ?? "agent",
    testOrigin: o.testOrigin,
    accepting: false,
  });
  const port = await link.start();
  announcer = new Announcer({ helperId, port, token, pid: process.pid });
  const a = announcer;
  // With no pairing file, no panel links to this helper or counts it.
  a.withdraw();
  const presence = new Presence({
    idleMs: o.idleMs,
    wake: () => {
      link.setAccepting(true);
      a.resume();
    },
    sleep: () => {
      a.withdraw();
      link.setAccepting(false);
      console.error("[cc3-mcp] idle: unlinked from the panel until the next call");
    },
  });
  // Set before the first pairing file is written, so that none stays whatever ends the process.
  const lastNet = () => a.close();
  process.on("exit", lastNet);

  // Sweeps every time, to catch a helper that died since and a file that was locked.
  const scan = () => {
    for (const t of listTargets(root, platform, o.years)) {
      const swept = sweep(path.join(t.folder, AGENTS_FOLDER), helperId);
      if (swept.length > 0)
        console.error(`[cc3-mcp] removed stale pairing files: ${swept.join(", ")}`);
      a.announceInto(t.folder);
    }
  };
  scan();
  const rescan = setInterval(scan, RESCAN_MS);
  const beat = setInterval(() => a.beat(), HEARTBEAT_MS);

  const server = createServer({
    link,
    version: o.version,
    years: o.years,
    startedAt,
    tmpdir,
    presence,
  });
  server.server.oninitialized = () => a.setClient(server.server.getClientVersion()?.name);
  /** Also used when startup fails halfway. */
  const unwind = async () => {
    presence.close();
    clearInterval(rescan);
    clearInterval(beat);
    a.close();
    process.off("exit", lastNet);
    removePending();
    await link.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  };

  let ending: Promise<void> | null = null;
  /** Every way out goes through this, and several can happen at once. */
  const shutdown = (why: string): Promise<void> => {
    if (ending !== null) return ending;
    ending = (async () => {
      console.error(`[cc3-mcp] shutting down: ${why}`);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          console.error("[cc3-mcp] closing took too long: exiting anyway");
          resolve();
        }, SHUTDOWN_MS);
        timer.unref();
      });
      await Promise.race([unwind(), late]);
      clearTimeout(timer);
      (o.exit ?? ((c) => process.exit(c)))(0);
    })();
    return ending;
  };

  const stdin = o.stdin ?? process.stdin;
  const transport = new StdioServerTransport(stdin, o.stdout ?? process.stdout);
  // An MCP client normally ends the session by closing our stdin.
  stdin.on("end", () => void shutdown("stdin ended"));
  stdin.on("close", () => void shutdown("stdin closed"));
  server.server.onclose = () => void shutdown("transport closed");
  try {
    await server.connect(transport);
  } catch (e) {
    await unwind();
    throw e;
  }

  return { port, helperId, announcer: a, link, presence, shutdown };
}
