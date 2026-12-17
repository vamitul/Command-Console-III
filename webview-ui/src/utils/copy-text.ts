import type { Envelope } from "../../../types/messages";
import { isEnvelopeNode } from "../../../types/guards";
import { itemScope, keyScope, NO_HINT, type EnumScope } from "./enum-resolve";

/**
 * Copies what the engine sent, collapsed branches and long strings included, not what the screen
 * shows. Never asks the engine again.
 */

/** A branch the engine cut at Max depth. */
export const notSent = (maxDepth: number) => `not sent: deeper than Max depth (${maxDepth})`;

export interface CopyOptions {
  maxDepth: number;
  /** Also writes the error's line and stack. */
  thrown?: boolean;
  /** Where the value sits, to resolve its enum values. */
  scope?: EnumScope;
  /** Names an enum value as the panel shows it. Without it, the engine's text is used. */
  enumName?: (text: string, scope: EnumScope) => string;
}

const INDENT = "  ";

/** `body` holds the lines under `head`, each already indented one step. */
interface Block {
  head: string;
  body: string[];
}

const leaf = (head: string): Block => ({ head, body: [] });

function lines(text: string): Block {
  const [head, ...rest] = text.split(/\r\n|\r|\n/);
  return { head, body: rest.map((l) => INDENT + l) };
}

function errorText(env: Extract<Envelope, { dataType: "ERROR" }>, thrown: boolean): string {
  const { name, message, line, stack } = env.response;
  const first = `${name}: ${message}`;
  if (!thrown) return first;
  return first + (line !== undefined ? ` (line ${line})` : "") + (stack ? `\n${stack}` : "");
}

function scalarText(env: Envelope, opts: CopyOptions): string | undefined {
  switch (env.dataType) {
    case "STRING":
      return `"${env.response}"`;
    case "NUMBER":
    case "BOOLEAN":
    case "REGEXP":
    case "SYMBOL":
    case "DATE":
    case "UKN":
      return String(env.response);
    case "ENUM":
      return opts.enumName ? opts.enumName(env.response, opts.scope ?? NO_HINT) : env.response;
    case "BIGINT":
      return `${env.response}n`;
    case "UNDEFINED":
      return "undefined";
    case "NULL":
      return "null";
    case "FUNCTION":
      return `ƒ ${env.response.name}()`;
    case "NATIVE":
      return `[object ${env.response}]`;
    case "COLLECTION":
      return `[object ${env.response.replace(/ \(\d+\)$/, "")}]`;
    case "PROMISE":
      return "Promise";
    case "INSTANCE":
      return env.response.text === undefined
        ? env.response.className
        : `${env.response.className} [${env.response.text}]`;
    case "FILE":
      return `File [${env.response}]`;
    case "FOLDER":
      return `Folder [${env.response}]`;
    case "UNITVALUE":
      return `UnitValue [${env.response}]`;
    case "NTD":
      return notSent(opts.maxDepth);
    default:
      return undefined;
  }
}

/** The child's body is already indented one step. */
function row(label: string, sep: string, child: Block): string[] {
  return [`${label}${sep} ${child.head}`, ...child.body];
}

function block(env: unknown, opts: CopyOptions): Block {
  if (!isEnvelopeNode(env)) return lines(rawText(env));
  const scope = opts.scope ?? NO_HINT;
  const child = (e: Envelope, at: EnumScope = NO_HINT) =>
    block(e, { ...opts, thrown: false, scope: at });
  const container = (head: string, rows: string[][]): Block => ({
    head,
    body: rows.flat().map((l) => INDENT + l),
  });
  switch (env.dataType) {
    case "ARRAY":
      return container(
        `Array(${env.response.length})`,
        env.response.map((e, i) => row(String(i), ":", child(e, itemScope(scope)))),
      );
    case "SET":
      return container(
        `Set(${env.response.length})`,
        env.response.map((e, i) => row(String(i), ":", child(e, itemScope(scope)))),
      );
    case "MAP":
      return container(
        `Map(${env.response.length})`,
        env.response.map((pair, i) =>
          Array.isArray(pair)
            ? row(child(pair[0]).head, " =>", child(pair[1]))
            : row(String(i), ":", child(pair)),
        ),
      );
    case "OBJECT":
      return container(
        env.className === undefined ? "Object" : `Object "${env.className}"`,
        Object.entries(env.response).map(([k, e]) => row(k, ":", child(e, keyScope(scope, k)))),
      );
    case "REFLECTION":
    case "REFLINFO": {
      const kind = env.dataType === "REFLECTION" ? "Reflection" : "ReflectionInfo";
      const rows: string[][] = [];
      if (env.dataType === "REFLINFO") {
        for (const key of ["type", "dataType"] as const)
          if (env.response[key] !== "") rows.push(row(key, ":", leaf(`"${env.response[key]}"`)));
      }
      for (const [k, e] of Object.entries(env.response.members)) rows.push(row(k, ":", child(e)));
      return container(env.response.name ? `${kind} [${env.response.name}]` : kind, rows);
    }
    case "XML": {
      const xml = lines(env.response);
      return { head: `XML ${xml.head}`, body: xml.body };
    }
    case "ERROR":
      return lines(errorText(env, opts.thrown === true));
    case "UKN":
      return lines(env.response);
    default:
      return leaf(scalarText(env, opts) ?? rawText(env));
  }
}

/** A value on its own is copied bare: a string without quotes, XML as its source. */
export function copyAsText(env: Envelope, opts: CopyOptions): string {
  try {
    if (isEnvelopeNode(env)) {
      switch (env.dataType) {
        case "STRING":
        case "XML":
        case "UKN":
          return env.response;
        case "ERROR":
          return errorText(env, opts.thrown === true);
      }
    }
    const b = block(env, opts);
    return [b.head, ...b.body].join("\n");
  } catch {
    return rawText(env);
  }
}

export function logAsText(parts: Envelope[], opts: CopyOptions): string {
  return parts.map((p) => copyAsText(p, opts)).join(" ");
}

function isoDate(text: string): string {
  const t = Date.parse(text);
  return Number.isNaN(t) ? text : new Date(t).toISOString();
}

/** Has no prototype, so a key named "__proto__" is an ordinary key. */
const jsonObject = (): Record<string, unknown> => Object.create(null) as Record<string, unknown>;

function mapToJson(response: unknown[], child: (e: Envelope) => unknown): unknown {
  const pairs = response.filter((p): p is [Envelope, Envelope] => Array.isArray(p));
  const keyed =
    pairs.length === response.length &&
    pairs.every(([k]) => isEnvelopeNode(k) && k.dataType === "STRING");
  if (!keyed)
    return response.map((p) =>
      Array.isArray(p) ? p.map((e) => child(e as Envelope)) : child(p as Envelope),
    );
  const out = jsonObject();
  for (const [k, v] of pairs) out[(k as { response: string }).response] = child(v);
  return out;
}

function reflectionToJson(
  env: Extract<Envelope, { dataType: "REFLECTION" | "REFLINFO" }>,
  child: (e: Envelope) => unknown,
): unknown {
  const out = jsonObject();
  out.name = env.response.name;
  if (env.dataType === "REFLINFO") {
    out.type = env.response.type;
    out.dataType = env.response.dataType;
  }
  for (const [k, e] of Object.entries(env.response.members)) out[k] = child(e);
  return out;
}

/** UNDEFINED stays `undefined`: JSON.stringify drops such a key, and writes null in an array. */
function toJson(env: unknown, opts: CopyOptions): unknown {
  if (!isEnvelopeNode(env)) return rawText(env);
  const scope = opts.scope ?? NO_HINT;
  const child = (e: Envelope, at: EnumScope = NO_HINT) =>
    toJson(e, { ...opts, thrown: false, scope: at });
  switch (env.dataType) {
    case "STRING":
    case "BOOLEAN":
      return env.response;
    case "NUMBER":
      // NaN and ±Infinity arrive as their names, and JSON cannot hold them.
      return typeof env.response === "number" ? env.response : null;
    case "NULL":
      return null;
    case "UNDEFINED":
      return undefined;
    case "ARRAY":
    case "SET":
      return env.response.map((e) => child(e, itemScope(scope)));
    case "MAP":
      return mapToJson(env.response, child);
    case "OBJECT": {
      const out = jsonObject();
      for (const [k, e] of Object.entries(env.response)) out[k] = child(e, keyScope(scope, k));
      return out;
    }
    case "REFLECTION":
    case "REFLINFO":
      return reflectionToJson(env, child);
    case "FUNCTION":
      return env.response.source ?? `ƒ ${env.response.name}()`;
    case "DATE":
      return isoDate(env.response);
    case "FILE":
    case "FOLDER":
    case "UNITVALUE":
    case "XML":
      return env.response;
    case "INSTANCE":
      return env.response.text ?? env.response.className;
    case "ERROR":
      return errorText(env, true).split("\n")[0];
    default:
      return scalarText(env, opts) ?? rawText(env);
  }
}

/** Always valid JSON. What JSON cannot hold is copied as its text. */
export function copyAsJson(env: Envelope, opts: CopyOptions): string {
  try {
    return JSON.stringify(toJson(env, opts), null, 2) ?? "null";
  } catch {
    return JSON.stringify(rawText(env));
  }
}

export function logAsJson(parts: Envelope[], opts: CopyOptions): string {
  if (parts.length === 1) return copyAsJson(parts[0], opts);
  try {
    return JSON.stringify(
      parts.map((p) => toJson(p, opts) ?? null),
      null,
      2,
    );
  } catch {
    return JSON.stringify(parts.map(rawText));
  }
}

export function isIncomplete(env: unknown, depth = 0): boolean {
  if (depth > 64 || !isEnvelopeNode(env)) return false;
  const deeper = (e: unknown) => isIncomplete(e, depth + 1);
  switch (env.dataType) {
    case "NTD":
      return true;
    case "ARRAY":
    case "SET":
      return env.response.some(deeper);
    case "MAP":
      return env.response.some((p) => (Array.isArray(p) ? p.some(deeper) : deeper(p)));
    case "OBJECT":
      return Object.values(env.response).some(deeper);
    case "REFLECTION":
    case "REFLINFO":
      return Object.values(env.response.members).some(deeper);
    default:
      return false;
  }
}

/**
 * The path of an ExtendScript File or Folder, or of a UXP file entry whose `nativePath` was sent
 * (CC3-F48). Without one, the menu offers no path items.
 */
export function nativePathOf(env: Envelope): string | undefined {
  if (!isEnvelopeNode(env)) return undefined;
  if (env.dataType === "FILE" || env.dataType === "FOLDER") return env.response;
  if (env.dataType !== "OBJECT") return undefined;
  const r = env.response;
  const flag = (k: string) => {
    const v = r[k];
    return isEnvelopeNode(v) && v.dataType === "BOOLEAN" && v.response;
  };
  const path = r.nativePath;
  if (!(flag("isFile") || flag("isFolder"))) return undefined;
  return isEnvelopeNode(path) && path.dataType === "STRING" ? path.response : undefined;
}

/** A quoted JS string literal. ES3 does not allow U+2028 and U+2029 in one, so they are escaped. */
export function escapedPath(path: string): string {
  return JSON.stringify(path)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * `X:\` becomes `/X/` with the drive's case kept, and `\\server\share` becomes `//server/share`. A
 * macOS path is unchanged.
 */
export function extendScriptPath(path: string): string {
  if (!path.includes("\\")) return path;
  return path
    .replace(/^([A-Za-z]):(\\|$)/, (_m, drive: string) => `/${drive}/`)
    .replace(/\\/g, "/");
}

export const byteSize = (text: string) => new TextEncoder().encode(text).length;

export function formatSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

/** For a value this module cannot read. JSON.stringify itself may throw. */
function rawText(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return "[unreadable value]";
  }
}
