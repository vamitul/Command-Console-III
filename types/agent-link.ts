/**
 * The protocol between the MCP helper and the panel's webview, over a WebSocket on 127.0.0.1
 * (CC3-D31). The link lives in the webview, never in the host.
 *
 * Import nothing here: the helper's build inlines this file. The checks return null or false for
 * malformed input and never throw.
 */

/** Raise it on any incompatible change: a mismatch closes the link with `CLOSE_PROTOCOL`. */
export const LINK_PROTOCOL = 1;

/** The helper refuses longer code. */
export const MAX_CODE_BYTES = 4 * 1024 * 1024;
/** The panel answers `TOO_LARGE` instead of a longer reply. */
export const MAX_REPLY_BYTES = 8 * 1024 * 1024;
/** The socket's own limit, a backstop: the senders check the two above. */
export const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;
/** In code points. */
export const MAX_CLIENT_LENGTH = 64;
/** The panel's hello must arrive within this, or the helper closes with `CLOSE_AUTH`. */
export const HELLO_TIMEOUT_MS = 3000;
export const HEARTBEAT_MS = 15000;
/** The panel ignores a pairing file whose heartbeat is older than this. */
export const STALE_AFTER_MS = 45000;
/** Each side pings this often; two missed pongs close the link. */
export const PING_MS = 20000;

/** Bad token, bad origin, or no hello in time. */
export const CLOSE_AUTH = 4001;
/** The two sides speak different `LINK_PROTOCOL`s; the close reason names both. */
export const CLOSE_PROTOCOL = 4002;

/** The pairing file's folder, inside CC3's per-version data folder. */
export const AGENTS_FOLDER = "agents";

export type AgentTool =
  | "run_script"
  | "get_context"
  | "lookup_api"
  | "inspect"
  | "render"
  | "get_history"
  | "highlight"
  | "wait_for_selection"
  | "outline";

/** How many items a page holds when the call does not say. */
export const LOOKUP_PAGE_DEFAULT = 200;
export const INSPECT_PAGE_DEFAULT = 50;
/** The largest page a call may ask for. */
export const PAGE_MAX = 500;
/** Small, because an entry carries its code and its result. */
export const HISTORY_PAGE_DEFAULT = 20;
/** For a specifier, a property, a query or a path: a longer one is refused. */
export const MAX_NAME_LENGTH = 4096;

/** The image's longer side, in pixels. */
export const RENDER_SIZE_DEFAULT = 1200;
export const RENDER_SIZE_MIN = 100;
export const RENDER_SIZE_MAX = 4000;

/** Items in each of outline's lists; a call may ask for up to PAGE_MAX. */
export const OUTLINE_LIMIT_DEFAULT = 100;

/** For wait_for_selection. */
export const WAIT_TIMEOUT_DEFAULT_S = 120;
export const WAIT_TIMEOUT_MAX_S = 600;

export type AgentEngine = "extendscript" | "uxp";

export type AgentErrorCode =
  /** Allow agents is off in Preferences. */
  | "NOT_ALLOWED"
  /** Too many outstanding calls on the link, or in all. */
  | "BUSY"
  /** The reply is over MAX_REPLY_BYTES. The run did happen. */
  | "TOO_LARGE"
  /** The call's deadline passed before it could start. */
  | "EXPIRED"
  | "BAD_ARGS"
  /** The host could not answer (a failed read, an engine error outside the script). */
  | "FAILED";
export const AGENT_ERROR_CODES: readonly AgentErrorCode[] = [
  "NOT_ALLOWED",
  "BUSY",
  "TOO_LARGE",
  "EXPIRED",
  "BAD_ARGS",
  "FAILED",
];

/** `<versionFolder>/agents/<helperId>.json`, written by the helper, read by the host. */
export interface HelperAnnouncement {
  protocol: number;
  helperId: string;
  port: number;
  token: string;
  pid: number;
  client: string;
  /** Epoch ms. */
  started: number;
  /** Epoch ms, rewritten every HEARTBEAT_MS. */
  heartbeat: number;
}

export interface PanelInfo {
  year: number;
  appVersion: string;
  major: number;
  cc3Version: string;
}

export interface RunScriptArgs {
  engine: AgentEngine;
  code: string;
  /** Run on a hidden copy of the document instead. */
  sandbox?: SandboxArgs;
}

/**
 * The code gets the copy as `sandboxDocument`. It is opened without a window and closed unsaved
 * (CC3-T102).
 */
export interface SandboxArgs {
  /** Where the copy is saved: an `.indd` the helper chooses and removes. */
  path: string;
  /** The document to copy. Absent: the active one. */
  document?: string;
  /** Exports a page of the copy before it closes. It must not name a `document`. */
  render?: RenderArgs;
}

export interface OutlineArgs {
  document?: string;
  limit?: number;
}

export interface LookupArgs {
  query: string;
  offset?: number;
  limit?: number;
}

export interface InspectArgs {
  /** A specifier (`toSpecifier()`). Absent: the application. */
  target?: string;
  /** List this property's items instead, a page at a time. */
  property?: string;
  offset?: number;
  limit?: number;
}

export interface RenderArgs {
  /** Chosen by the helper, which reads the PNG back. */
  path: string;
  /** Absent: the active one. */
  document?: string;
  /** Absent: the page the window shows. */
  page?: number;
  spread?: boolean;
  /** The longer side, in pixels. */
  size?: number;
}

/** `offset` counts from the newest entry. */
export interface HistoryArgs {
  offset?: number;
  limit?: number;
  engine?: AgentEngine;
  failed?: boolean;
  by?: "user" | "agent";
}

export interface HighlightArgs {
  /** A specifier. */
  target: string;
  /** The window zooms to the target unless this is false. */
  zoom?: boolean;
}

export interface WaitArgs {
  /**
   * Must end before the call's `deadline`, so that the panel's "timed out" answer arrives before
   * the helper gives up.
   */
  timeoutMs: number;
}

/**
 * In the hello and the welcome, `proof` shows that the sender holds the pairing file's token, which
 * is never sent. A process that took a dead helper's port learns nothing it can use, and the panel
 * runs no call from it.
 */
export type HelloFrame = {
  t: "hello";
  protocol: number;
  nonce: string;
  proof: string;
  panel: PanelInfo;
};
export type WelcomeFrame = {
  t: "welcome";
  protocol: number;
  helperId: string;
  client: string;
  proof: string;
};
export type CallFrame =
  | { t: "call"; id: number; tool: "run_script"; args: RunScriptArgs; deadline: number }
  | { t: "call"; id: number; tool: "get_context"; args: Record<string, never>; deadline: number }
  | { t: "call"; id: number; tool: "lookup_api"; args: LookupArgs; deadline: number }
  | { t: "call"; id: number; tool: "inspect"; args: InspectArgs; deadline: number }
  | { t: "call"; id: number; tool: "render"; args: RenderArgs; deadline: number }
  | { t: "call"; id: number; tool: "get_history"; args: HistoryArgs; deadline: number }
  | { t: "call"; id: number; tool: "highlight"; args: HighlightArgs; deadline: number }
  | { t: "call"; id: number; tool: "wait_for_selection"; args: WaitArgs; deadline: number }
  | { t: "call"; id: number; tool: "outline"; args: OutlineArgs; deadline: number };
export type CancelFrame = { t: "cancel"; id: number };
export type StartedFrame = { t: "started"; id: number };
export type ReplyFrame =
  | { t: "reply"; id: number; ok: true; value: unknown }
  | { t: "reply"; id: number; ok: false; error: { code: AgentErrorCode; message: string } };
export type PingFrame = { t: "ping" };
export type PongFrame = { t: "pong" };

export type HelperFrame = WelcomeFrame | CallFrame | CancelFrame | PingFrame | PongFrame;
export type PanelFrame = HelloFrame | StartedFrame | ReplyFrame | PingFrame | PongFrame;
export type Frame = HelperFrame | PanelFrame;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNonEmptyStr = (v: unknown): v is string => typeof v === "string" && v !== "";
const isNat = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isPort = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v > 0 && v < 65536;

const HEX64 = /^[0-9a-f]{64}$/;
const isHex64 = (v: unknown): v is string => typeof v === "string" && HEX64.test(v);
// oxlint-disable-next-line no-control-regex -- stripping control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
/** For `.test`: a /g regex keeps its lastIndex between calls. */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
const CONTROL_CHAR = /[\u0000-\u001f\u007f-\u009f]/;

/** `"agent"` when nothing is left or `v` is not a string. */
export function cleanClient(v: unknown): string {
  if (typeof v !== "string") return "agent";
  const s = Array.from(v.replace(CONTROL, "").trim()).slice(0, MAX_CLIENT_LENGTH).join("");
  return s === "" ? "agent" : s;
}

/** The UTF-8 length of a string, without allocating it. Lone surrogates count as 3 (U+FFFD). */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

export function isHelperAnnouncement(v: unknown): v is HelperAnnouncement {
  return (
    isObj(v) &&
    isNat(v.protocol) &&
    isNonEmptyStr(v.helperId) &&
    v.helperId.length <= 64 &&
    isPort(v.port) &&
    isHex64(v.token) &&
    isNat(v.pid) &&
    isStr(v.client) &&
    isNat(v.started) &&
    isNat(v.heartbeat)
  );
}

function isPanelInfo(v: unknown): v is PanelInfo {
  return isObj(v) && isNat(v.year) && isStr(v.appVersion) && isNat(v.major) && isStr(v.cc3Version);
}

const isName = (v: unknown): v is string => isStr(v) && v.length <= MAX_NAME_LENGTH;
const isOptName = (v: unknown) => v === undefined || (isName(v) && v !== "");
const isOptNat = (v: unknown) => v === undefined || isNat(v);
const isOptLimit = (v: unknown) => v === undefined || (isNat(v) && v >= 1 && v <= PAGE_MAX);

/** The panel checks it again, because InDesign writes there. */
export function isRenderPath(v: unknown): v is string {
  return (
    isName(v) && /^(?:[A-Za-z]:[\\/]|\/)/.test(v) && /\.png$/i.test(v) && !CONTROL_CHAR.test(v)
  );
}

/** The panel checks it again, because InDesign writes there. */
export function isSandboxPath(v: unknown): v is string {
  return (
    isName(v) && /^(?:[A-Za-z]:[\\/]|\/)/.test(v) && /\.indd$/i.test(v) && !CONTROL_CHAR.test(v)
  );
}

export function isRenderArgs(v: unknown): v is RenderArgs {
  return (
    isObj(v) &&
    isRenderPath(v.path) &&
    isOptName(v.document) &&
    (v.page === undefined || (isNat(v.page) && v.page >= 1)) &&
    (v.spread === undefined || typeof v.spread === "boolean") &&
    (v.size === undefined || isRenderSize(v.size))
  );
}

/** The render must not name a document: it is always of the copy. */
export function isSandboxArgs(v: unknown): v is SandboxArgs {
  return (
    isObj(v) &&
    isSandboxPath(v.path) &&
    isOptName(v.document) &&
    (v.render === undefined || (isRenderArgs(v.render) && v.render.document === undefined))
  );
}

export const isRenderSize = (v: unknown): v is number =>
  isNat(v) && v >= RENDER_SIZE_MIN && v <= RENDER_SIZE_MAX;

export const isWaitMs = (v: unknown): v is number =>
  isNat(v) && v >= 1000 && v <= WAIT_TIMEOUT_MAX_S * 1000;

const objArgs = (check: (a: Obj) => boolean) => (args: unknown) => isObj(args) && check(args);

const isEngineName = (v: unknown) => v === "extendscript" || v === "uxp";
const isOptBool = (v: unknown) => v === undefined || typeof v === "boolean";

/** A Map, not an object: a tool named "constructor" must find nothing. */
const CALL_ARG_CHECKS = new Map<unknown, (args: unknown) => boolean>([
  ["get_context", isObj],
  [
    "lookup_api",
    objArgs(
      (a) => isName(a.query) && a.query.trim() !== "" && isOptNat(a.offset) && isOptLimit(a.limit),
    ),
  ],
  [
    "inspect",
    objArgs(
      (a) =>
        isOptName(a.target) && isOptName(a.property) && isOptNat(a.offset) && isOptLimit(a.limit),
    ),
  ],
  ["render", isRenderArgs],
  ["outline", objArgs((a) => isOptName(a.document) && isOptLimit(a.limit))],
  [
    "get_history",
    objArgs(
      (a) =>
        isOptNat(a.offset) &&
        isOptLimit(a.limit) &&
        (a.engine === undefined || isEngineName(a.engine)) &&
        isOptBool(a.failed) &&
        (a.by === undefined || a.by === "user" || a.by === "agent"),
    ),
  ],
  ["highlight", objArgs((a) => isName(a.target) && a.target !== "" && isOptBool(a.zoom))],
  ["wait_for_selection", objArgs((a) => isWaitMs(a.timeoutMs))],
  [
    "run_script",
    objArgs(
      (a) =>
        isEngineName(a.engine) &&
        isStr(a.code) &&
        (a.sandbox === undefined || isSandboxArgs(a.sandbox)),
    ),
  ],
]);

function isCall(o: Obj): boolean {
  if (!isNat(o.id) || !isNat(o.deadline)) return false;
  const check = CALL_ARG_CHECKS.get(o.tool);
  return check !== undefined && check(o.args);
}

function isReply(o: Obj): boolean {
  if (!isNat(o.id)) return false;
  if (o.ok === true) return "value" in o;
  if (o.ok === false)
    return (
      isObj(o.error) &&
      isStr(o.error.code) &&
      (AGENT_ERROR_CODES as readonly string[]).includes(o.error.code) &&
      isStr(o.error.message)
    );
  return false;
}

/**
 * Extra fields are allowed, so that a newer protocol's hello still parses. Its version is compared
 * elsewhere.
 */
export function parseFrame(text: unknown): Frame | null {
  if (typeof text !== "string") return null;
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(o)) return null;
  switch (o.t) {
    case "hello":
      return isNat(o.protocol) && isHex64(o.nonce) && isHex64(o.proof) && isPanelInfo(o.panel)
        ? (o as Frame)
        : null;
    case "welcome":
      return isNat(o.protocol) && isNonEmptyStr(o.helperId) && isStr(o.client) && isHex64(o.proof)
        ? (o as Frame)
        : null;
    case "call":
      return isCall(o) ? (o as Frame) : null;
    case "cancel":
    case "started":
      return isNat(o.id) ? (o as Frame) : null;
    case "reply":
      return isReply(o) ? (o as Frame) : null;
    case "ping":
    case "pong":
      return o as Frame;
    default:
      return null;
  }
}

export function errorReply(id: number, code: AgentErrorCode, message: string): ReplyFrame {
  return { t: "reply", id, ok: false, error: { code, message } };
}

export function replyText(id: number, value: unknown): string {
  let text: string;
  try {
    text = JSON.stringify({ t: "reply", id, ok: true, value } satisfies ReplyFrame);
  } catch (e) {
    return JSON.stringify(
      errorReply(id, "FAILED", `the result could not be serialized: ${String(e)}`),
    );
  }
  if (typeof text !== "string")
    return JSON.stringify(errorReply(id, "FAILED", "the result could not be serialized"));
  const bytes = utf8Length(text);
  if (bytes > MAX_REPLY_BYTES)
    return JSON.stringify(
      errorReply(
        id,
        "TOO_LARGE",
        `the result is ${bytes} bytes serialized, over the ${MAX_REPLY_BYTES}-byte limit; the run happened and its result is in the console`,
      ),
    );
  return text;
}

// HMAC-SHA256 in plain JS: the webview may have no crypto.subtle (a file:// page), and the helper
// inlines this file. agent-link.test.ts pins it against Node's crypto.

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256(data: Uint8Array): Uint8Array {
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLength = data.length * 8;
  const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(padded.length - 4, bitLength >>> 0);
  const w = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!;
      const b = w[i - 2]!;
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as number[];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e! >>> 6) | (e! << 26)) ^ ((e! >>> 11) | (e! << 21)) ^ ((e! >>> 25) | (e! << 7));
      const ch = (e! & f!) ^ (~e! & g!);
      const t1 = (hh! + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 =
        ((a! >>> 2) | (a! << 30)) ^ ((a! >>> 13) | (a! << 19)) ^ ((a! >>> 22) | (a! << 10));
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d! + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a!) >>> 0;
    h[1] = (h[1]! + b!) >>> 0;
    h[2] = (h[2]! + c!) >>> 0;
    h[3] = (h[3]! + d!) >>> 0;
    h[4] = (h[4]! + e!) >>> 0;
    h[5] = (h[5]! + f!) >>> 0;
    h[6] = (h[6]! + g!) >>> 0;
    h[7] = (h[7]! + hh!) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]!);
  return out;
}

const utf8 = (s: string) => new TextEncoder().encode(s);
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function hmacSha256Hex(key: string, message: string): string {
  let k: Uint8Array = utf8(key);
  if (k.length > 64) k = sha256(k);
  const ipad = new Uint8Array(64 + utf8(message).length);
  const opad = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    const x = k[i] ?? 0;
    ipad[i] = x ^ 0x36;
    opad[i] = x ^ 0x5c;
  }
  ipad.set(utf8(message), 64);
  opad.set(sha256(ipad), 64);
  return toHex(sha256(opad));
}

export const panelProof = (token: string, nonce: string) =>
  hmacSha256Hex(token, `cc3-panel:${nonce}`);
export const helperProof = (token: string, nonce: string) =>
  hmacSha256Hex(token, `cc3-helper:${nonce}`);

/** Two hex strings equal, in time that does not depend on where they differ. */
export function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function newNonce(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return toHex(b);
}
