import type { AgentRender, AgentToolArgs } from "../../types/messages";
import { RENDER_SIZE_DEFAULT } from "../../types/agent-link";
import type { DictionaryOutcome, RenderRequest } from "../console/run-script";
import { INSPECT_BUSY } from "./inspect";

/** The engine exports; this side only asks it and checks what comes back. */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isPos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const isWhole = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;

export function toRender(v: unknown): AgentRender | null {
  if (!isObj(v) || !isObj(v.document) || !isObj(v.page)) return null;
  const { document: d, page: p } = v;
  if (!isStr(d.name) || !(d.specifier === null || isStr(d.specifier))) return null;
  if (!isStr(p.name) || !isWhole(p.position) || !isWhole(p.count) || p.position > p.count)
    return null;
  if (!isPos(v.width) || !isPos(v.height) || !isPos(v.resolution)) return null;
  if (v.spread !== undefined && !(Array.isArray(v.spread) && v.spread.every(isStr))) return null;
  const render: AgentRender = {
    document: { name: d.name, specifier: d.specifier },
    page: { name: p.name, position: p.position, count: p.count },
    width: v.width,
    height: v.height,
    resolution: v.resolution,
  };
  if (v.spread !== undefined) render.spread = v.spread as string[];
  return render;
}

export async function render(
  req: AgentToolArgs["render"],
  run: (r: RenderRequest) => Promise<DictionaryOutcome>,
): Promise<{ render: AgentRender } | { error: string }> {
  const out = await run({
    path: req.path,
    document: req.document,
    page: req.page ?? 0,
    spread: req.spread === true,
    size: req.size ?? RENDER_SIZE_DEFAULT,
  });
  if (!out.ok) return { error: out.busy ? INSPECT_BUSY : out.message };
  const rendered = toRender(out.data);
  return rendered
    ? { render: rendered }
    : { error: "The render engine sent an answer that is not a render" };
}
