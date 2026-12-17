/**
 * Test payloads the receiver can check without the original. Each character of a "string"
 * depends only on its index. "entries" look like STATE_RESTORED's and come with a
 * checksum of their JSON.
 */
import type {
  ConsoleEntry,
  ProbePayload,
  ProbeReceived,
  ProbeShape,
  ProbeUpload,
} from "./messages";
import { isObject } from "./guards";

/** In characters, for both sides. */
export const PROBE_MAX_SIZE = 256 * 1024 * 1024;
const MAX_PROBE_ID = 128;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const CODES = Array.from(ALPHABET, (c) => c.charCodeAt(0));
const CHUNK = 8192;

const isShape = (v: unknown): v is ProbeShape => v === "string" || v === "entries";

/** An integer hash of the index, so the string does not repeat itself. */
export function probeCode(i: number): number {
  let x = Math.imul(i ^ (i >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return CODES[(x ^ (x >>> 15)) & 63];
}

export function probeString(length: number, from = 0): string {
  const parts: string[] = [];
  const codes: number[] = [];
  for (let at = 0; at < length; at += CHUNK) {
    const n = Math.min(CHUNK, length - at);
    if (n < CHUNK) codes.length = n;
    for (let k = 0; k < n; k++) codes[k] = probeCode(from + at + k);
    parts.push(String.fromCharCode.apply(null, codes));
  }
  return parts.join("");
}

export function probeStringProblem(s: unknown, size: number): string | null {
  if (typeof s !== "string") return `data is ${typeOf(s)}, not a string`;
  if (s.length !== size) return `length ${s.length}, expected ${size}`;
  if (size > 0 && s.charCodeAt(size - 1) !== probeCode(size - 1))
    return "the last character differs";
  for (let i = 0; i < size; i++) {
    if (s.charCodeAt(i) !== probeCode(i)) return `character ${i} differs`;
  }
  return null;
}

export function probeChecksum(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function probeEntry(i: number): ConsoleEntry {
  const engine = i % 2 === 0 ? "extendscript" : "uxp";
  const requestId = `probe-${i}`;
  return {
    requestId,
    engine,
    input: `app.documents.item(${i}).pages.everyItem().name`,
    timestamp: 1700000000000 + i,
    result: {
      requestId,
      engine,
      ok: true,
      result: {
        dataType: "OBJECT",
        response: {
          name: { dataType: "STRING", response: probeString(64, i * 64) },
          index: { dataType: "NUMBER", response: i },
          pages: {
            dataType: "ARRAY",
            response: [
              { dataType: "NATIVE", response: "Page" },
              { dataType: "COLLECTION", response: "Pages (12)" },
              { dataType: "BOOLEAN", response: i % 3 === 0 },
            ],
          },
        },
      },
      logs: [{ level: "log", parts: [{ dataType: "STRING", response: `line ${i}` }] }],
      durationMs: i % 97,
    },
  };
}

const ENTRY_MIN_LENGTH = JSON.stringify(probeEntry(0)).length;

/** No entry is shorter than entry 0, so this many always reach `size`. */
export function probeEntryCount(size: number): number {
  return Math.max(1, Math.ceil(size / ENTRY_MIN_LENGTH));
}

export function probeEntries(size: number): ConsoleEntry[] {
  const n = probeEntryCount(size);
  return Array.from({ length: n }, (_, i) => probeEntry(i));
}

export function probeEntriesProblem(
  data: unknown,
  size: number,
  checksum: unknown,
): { problem: string | null; length?: number } {
  if (!Array.isArray(data)) return { problem: `data is ${typeOf(data)}, not an array` };
  const n = probeEntryCount(size);
  if (data.length !== n) return { problem: `${data.length} entries, expected ${n}` };
  const last = data[n - 1] as unknown;
  if (!isObject(last) || last.requestId !== `probe-${n - 1}`) {
    return { problem: "the last entry differs" };
  }
  if (typeof checksum !== "number") return { problem: "no checksum" };
  const json = JSON.stringify(data);
  if (probeChecksum(json) !== checksum) return { problem: "checksum differs", length: json.length };
  return { problem: null, length: json.length };
}

/** For a problem message: a bad value can be huge, so it is cut. */
function shown(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v.length > 40 ? v.slice(0, 40) + "..." : v);
  if (typeof v === "object" || typeof v === "function") return typeOf(v);
  return typeof v === "symbol" ? "a symbol" : `${v as number | boolean | bigint | undefined}`;
}

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  return typeof v;
}

export function probeIdOf(v: unknown): string | null {
  return isObject(v) &&
    typeof v.probeId === "string" &&
    v.probeId !== "" &&
    v.probeId.length <= MAX_PROBE_ID
    ? v.probeId
    : null;
}

export function probeSizeProblem(v: unknown): string | null {
  if (typeof v !== "number" || !Number.isInteger(v)) {
    return `size ${shown(v)} is not an integer`;
  }
  if (v < 1) return `size ${v} is below 1`;
  if (v > PROBE_MAX_SIZE) return `size ${v} is over the cap of ${PROBE_MAX_SIZE}`;
  return null;
}

export function probeRequestProblem(v: unknown): string | null {
  if (!isObject(v)) return "not an object";
  if (probeIdOf(v) === null) return "no probeId";
  if (!isShape(v.shape)) return `unknown shape ${shown(v.shape)}`;
  return probeSizeProblem(v.size);
}

type Clock = () => number;

/** Null without a usable probeId: nothing can be waiting for the answer. */
export function answerProbeRequest(v: unknown, now: Clock = Date.now): ProbePayload | null {
  const probeId = probeIdOf(v);
  if (probeId === null) return null;
  const problem = probeRequestProblem(v);
  if (problem !== null) return { probeId, ok: false, problem };
  const { shape, size } = v as { shape: ProbeShape; size: number };
  const t0 = now();
  if (shape === "string") {
    const data = probeString(size);
    return { probeId, ok: true, shape, data, length: data.length, buildMs: now() - t0 };
  }
  const data = probeEntries(size);
  const json = JSON.stringify(data);
  return {
    probeId,
    ok: true,
    shape,
    data,
    length: json.length,
    checksum: probeChecksum(json),
    buildMs: now() - t0,
  };
}

/** The answer never carries the data back. */
export function answerProbeUpload(
  v: unknown,
  receivedAt: number,
  now: Clock = Date.now,
): ProbeReceived | null {
  const probeId = probeIdOf(v);
  if (probeId === null) return null;
  const t0 = now();
  const refuse = (problem: string, length?: number): ProbeReceived => ({
    probeId,
    ok: false,
    problem,
    ...(length === undefined ? {} : { length }),
    receivedAt,
    verifyMs: now() - t0,
  });
  const problem = probeRequestProblem(v);
  if (problem !== null) return refuse(problem);
  const { shape, size, data, checksum } = v as unknown as ProbeUpload;
  if (shape === "string") {
    const bad = probeStringProblem(data, size);
    if (bad !== null) return refuse(bad, typeof data === "string" ? data.length : undefined);
    return { probeId, ok: true, length: size, receivedAt, verifyMs: now() - t0 };
  }
  const verdict = probeEntriesProblem(data, size, checksum);
  if (verdict.problem !== null) return refuse(verdict.problem, verdict.length);
  return { probeId, ok: true, length: verdict.length, receivedAt, verifyMs: now() - t0 };
}
