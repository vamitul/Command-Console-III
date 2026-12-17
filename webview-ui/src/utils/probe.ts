import { errorMessage, guarded } from "../../../types/guards";
import type { CommClientBridge } from "./comm-bridge";
import {
  probeChecksum,
  probeEntries,
  probeEntriesProblem,
  probeIdOf,
  probeSizeProblem,
  probeString,
  probeStringProblem,
} from "../../../types/probe";
import type {
  ID_to_UI,
  ProbePayload,
  ProbeReceived,
  ProbeShape,
  UI_to_ID,
} from "../../../types/messages";

/**
 * `window.__cc3Probe` sends one message of a given size through the real bridge and checks that it
 * arrived intact. `__cc3Probe.fetch("string", 20 * 2 ** 20)` goes from host to UI,
 * `__cc3Probe.send("entries", 20 * 2 ** 20)` from UI to host. It must never touch the console
 * state.
 */

export interface ProbeResult {
  ok: boolean;
  problem?: string;
  /** "down" is host to UI, "up" is UI to host. */
  direction: "down" | "up";
  shape: ProbeShape;
  size: number;
  length?: number;
  totalMs: number;
  /** The time the sender took to build the payload. */
  buildMs?: number;
  /** "up" only: time inside uxpHost.postMessage, which serializes synchronously. */
  postMs?: number;
  /**
   * From the sender's clock before posting to the receiver's on arrival: transport, copy and parse.
   */
  transitMs?: number;
  verifyMs?: number;
}

export interface ProbeApi {
  fetch(shape: ProbeShape, size: number, timeoutMs?: number): Promise<ProbeResult>;
  send(shape: ProbeShape, size: number, timeoutMs?: number): Promise<ProbeResult>;
}

type ProbeBridge = CommClientBridge<ID_to_UI, UI_to_ID>;

declare global {
  interface Window {
    __cc3Probe?: ProbeApi;
  }
}

const DEFAULT_TIMEOUT_MS = 120000;

interface Pending {
  direction: "down" | "up";
  shape: ProbeShape;
  size: number;
  started: number;
  extra: Partial<ProbeResult>;
  sentAt?: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (r: ProbeResult) => void;
}

const isShape = (v: unknown): v is ProbeShape => v === "string" || v === "entries";
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

export function installProbe(bridge: ProbeBridge, target: Window = window): ProbeApi {
  const pending = new Map<string, Pending>();
  let counter = 0;

  const finish = (probeId: string, outcome: Partial<ProbeResult> & { ok: boolean }) => {
    const p = pending.get(probeId);
    if (!p) return;
    pending.delete(probeId);
    clearTimeout(p.timer);
    p.resolve({
      direction: p.direction,
      shape: p.shape,
      size: p.size,
      ...p.extra,
      ...outcome,
      totalMs: Date.now() - p.started,
    });
  };

  const start = (
    direction: "down" | "up",
    shape: unknown,
    size: unknown,
    timeoutMs: unknown,
    post: (probeId: string, p: Pending) => void,
  ): Promise<ProbeResult> => {
    const started = Date.now();
    const shapeOk = isShape(shape);
    const problem = !shapeOk ? `unknown shape ${String(shape)}` : probeSizeProblem(size);
    if (problem !== null) {
      return Promise.resolve({
        ok: false,
        problem,
        direction,
        shape: shapeOk ? shape : "string",
        size: typeof size === "number" ? size : NaN,
        totalMs: 0,
      });
    }
    const wait = num(timeoutMs) ?? DEFAULT_TIMEOUT_MS;
    const probeId = `probe-${started.toString(36)}-${++counter}`;
    return new Promise<ProbeResult>((resolve) => {
      const p: Pending = {
        direction,
        shape: shape as ProbeShape,
        size: size as number,
        started,
        extra: {},
        resolve,
        timer: setTimeout(
          () => finish(probeId, { ok: false, problem: `no answer within ${wait}ms` }),
          wait,
        ),
      };
      pending.set(probeId, p);
      // The transport may throw on a message that is too big. That is a measured outcome.
      try {
        post(probeId, p);
      } catch (e) {
        finish(probeId, {
          ok: false,
          problem: `postMessage threw: ${errorMessage(e)}`,
        });
      }
    });
  };

  bridge.registerReceiver(
    "PROBE_PAYLOAD",
    guarded("PROBE_PAYLOAD", (payload: unknown) => {
      const arrived = Date.now();
      const probeId = probeIdOf(payload);
      const p = probeId === null ? undefined : pending.get(probeId);
      if (!p || probeId === null) return; // not ours, or too late: nobody is waiting
      const a = payload as ProbePayload;
      const host = {
        buildMs: num(a.buildMs),
        transitMs: num(a.sentAt) === undefined ? undefined : arrived - (a.sentAt as number),
      };
      if (a.ok !== true) {
        const problem = typeof a.problem === "string" ? a.problem : "refused, no reason given";
        finish(probeId, { ok: false, problem: `host: ${problem}`, ...host });
        return;
      }
      const t0 = Date.now();
      let problem: string | null;
      let length: number | undefined;
      if (p.shape === "string") {
        problem = probeStringProblem(a.data, p.size);
        length = typeof a.data === "string" ? a.data.length : undefined;
      } else {
        const v = probeEntriesProblem(a.data, p.size, a.checksum);
        problem = v.problem;
        length = v.length;
      }
      if (problem === null && num(a.length) !== length) {
        problem = `host says length ${String(a.length)}, received ${String(length)}`;
      }
      const verifyMs = Date.now() - t0;
      finish(probeId, {
        ok: problem === null,
        ...(problem === null ? {} : { problem }),
        length,
        verifyMs,
        ...host,
      });
    }),
  );

  bridge.registerReceiver(
    "PROBE_RECEIVED",
    guarded("PROBE_RECEIVED", (payload: unknown) => {
      const probeId = probeIdOf(payload);
      const p = probeId === null ? undefined : pending.get(probeId);
      if (!p || probeId === null) return;
      const a = payload as ProbeReceived;
      const sentAt = p.sentAt;
      const receivedAt = num(a.receivedAt);
      const ok = a.ok === true;
      finish(probeId, {
        ok,
        ...(ok
          ? {}
          : {
              problem: `host: ${typeof a.problem === "string" ? a.problem : "failed, no reason given"}`,
            }),
        length: num(a.length),
        verifyMs: num(a.verifyMs),
        transitMs:
          sentAt === undefined || receivedAt === undefined ? undefined : receivedAt - sentAt,
      });
    }),
  );

  const api: ProbeApi = {
    fetch: (shape, size, timeoutMs) =>
      start("down", shape, size, timeoutMs, (probeId) => {
        bridge.sendToClient("PROBE_REQUEST", { probeId, shape, size });
      }),
    send: (shape, size, timeoutMs) =>
      start("up", shape, size, timeoutMs, (probeId, p) => {
        const t0 = Date.now();
        const data = shape === "string" ? probeString(size) : probeEntries(size);
        const checksum = shape === "entries" ? probeChecksum(JSON.stringify(data)) : undefined;
        const sentAt = Date.now();
        p.extra.buildMs = sentAt - t0;
        p.sentAt = sentAt;
        bridge.sendToClient("PROBE_UPLOAD", {
          probeId,
          shape,
          size,
          data,
          ...(checksum === undefined ? {} : { checksum }),
        });
        p.extra.postMs = Date.now() - sentAt;
      }),
  };
  target.__cc3Probe = api;
  return api;
}
