import type { AgentOutline, OutlineStyles, AgentToolArgs } from "../../types/messages";
import { OUTLINE_LIMIT_DEFAULT } from "../../types/agent-link";
import type { DictionaryOutcome } from "../console/run-script";
import { INSPECT_BUSY } from "./inspect";

/**
 * Every list and item is checked field by field; one bad item makes the whole answer "not an
 * outline".
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isLen = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isOptStr = (v: unknown): v is string | null => v === null || isStr(v);

function isList(v: unknown, limit: number, item: (x: Obj) => boolean): boolean {
  return (
    isObj(v) &&
    isCount(v.total) &&
    Array.isArray(v.items) &&
    v.items.length <= Math.min(limit, v.total) &&
    v.items.every((x) => isObj(x) && item(x))
  );
}

function isStyles(v: unknown, limit: number): v is OutlineStyles {
  return (
    isObj(v) &&
    isCount(v.total) &&
    Array.isArray(v.names) &&
    v.names.length <= Math.min(limit, v.total) &&
    v.names.every(isStr)
  );
}

function isOutlineDocument(d: Obj): boolean {
  return (
    isStr(d.name) &&
    isOptStr(d.specifier) &&
    isOptStr(d.path) &&
    isBool(d.saved) &&
    isBool(d.modified) &&
    isLen(d.width) &&
    isLen(d.height) &&
    isBool(d.facingPages)
  );
}

const isPages = (v: unknown, limit: number) =>
  isList(
    v,
    limit,
    (p) => isStr(p.name) && isCount(p.position) && isOptStr(p.master) && isCount(p.items),
  );

const isMasters = (v: unknown, limit: number) =>
  isList(v, limit, (m) => isStr(m.name) && isCount(m.pages));

const isStories = (v: unknown, limit: number) =>
  isList(
    v,
    limit,
    (s) =>
      isOptStr(s.specifier) &&
      isCount(s.characters) &&
      isCount(s.paragraphs) &&
      isCount(s.frames) &&
      isBool(s.overset) &&
      isCount(s.overrides) &&
      Array.isArray(s.styles) &&
      s.styles.every(isStr) &&
      isStr(s.text),
  );

const isStyleSets = (s: unknown, limit: number) =>
  isObj(s) &&
  (["paragraph", "character", "object", "table", "cell"] as const).every((k) =>
    isStyles(s[k], limit),
  );

const isOverrides = (o: unknown) => isObj(o) && isCount(o.paragraphs) && isCount(o.stories);

const isLayers = (v: unknown, limit: number) =>
  isList(
    v,
    limit,
    (l) => isStr(l.name) && isBool(l.visible) && isBool(l.locked) && isCount(l.items),
  );

const isLinks = (l: unknown, limit: number) =>
  isList(l, limit, (k) => isStr(k.name) && isStr(k.status) && isOptStr(k.page) && isStr(k.path)) &&
  isObj((l as Obj).byStatus) &&
  Object.values((l as Obj).byStatus as Obj).every(isCount);

export function toOutline(v: unknown): AgentOutline | null {
  if (!isObj(v) || !isObj(v.document) || !isCount(v.limit) || v.limit < 1) return null;
  const limit = v.limit;
  if (!isOutlineDocument(v.document)) return null;
  const ok =
    isPages(v.pages, limit) &&
    isMasters(v.masters, limit) &&
    isStories(v.stories, limit) &&
    isStyleSets(v.styles, limit) &&
    isOverrides(v.overrides) &&
    isLayers(v.layers, limit) &&
    isLinks(v.links, limit) &&
    isCount(v.ms);
  return ok ? (v as unknown as AgentOutline) : null;
}

export async function outline(
  req: AgentToolArgs["outline"],
  run: (r: { document?: string; limit: number }) => Promise<DictionaryOutcome>,
): Promise<{ outline: AgentOutline } | { error: string }> {
  const out = await run({ document: req.document, limit: req.limit ?? OUTLINE_LIMIT_DEFAULT });
  if (!out.ok) return { error: out.busy ? INSPECT_BUSY : out.message };
  const checked = toOutline(out.data);
  return checked
    ? { outline: checked }
    : { error: "The outline engine sent an answer that is not an outline" };
}
