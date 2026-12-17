import type { AgentInspection, InspectValue, AgentToolArgs } from "../../types/messages";
import { INSPECT_PAGE_DEFAULT } from "../../types/agent-link";
import type { DictionaryOutcome, InspectRequest } from "../console/run-script";

/** The engine reads the DOM; this side only asks it and checks what comes back. */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNat = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isSpec = (v: unknown) => v === null || isStr(v);

const VALUE_DEPTH = 2;

export function isInspectValue(v: unknown, depth = 0): v is InspectValue {
  if (v === null || isStr(v) || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (!isObj(v)) return false;
  if ("enum" in v) return isStr(v.enum) && typeof v.value === "number";
  if ("object" in v) return isStr(v.object) && isSpec(v.specifier);
  if ("collection" in v) return isStr(v.collection) && typeof v.length === "number";
  if ("array" in v)
    return (
      isNat(v.array) &&
      Array.isArray(v.items) &&
      depth < VALUE_DEPTH &&
      v.items.every((x) => isInspectValue(x, depth + 1))
    );
  if ("text" in v) return isStr(v.text) && (v.class === undefined || isStr(v.class));
  if ("error" in v) return isStr(v.error);
  return false;
}

export function toInspection(v: unknown): AgentInspection | null {
  if (!isObj(v) || !isObj(v.target) || !isStr(v.target.class) || !isSpec(v.target.specifier))
    return null;
  if (!isNat(v.total) || !isNat(v.offset)) return null;
  if (v.kind === "properties") {
    const ok =
      Array.isArray(v.properties) &&
      v.properties.every((p) => isObj(p) && isStr(p.name) && isInspectValue(p.value));
    return ok ? (v as unknown as AgentInspection) : null;
  }
  if (v.kind === "items") {
    const ok =
      isStr(v.property) &&
      Array.isArray(v.items) &&
      v.items.every(
        (i) =>
          isObj(i) &&
          isNat(i.index) &&
          isInspectValue(i.value) &&
          (i.name === undefined || isStr(i.name)),
      );
    return ok ? (v as unknown as AgentInspection) : null;
  }
  return null;
}

/** The engine is busy: a console command or the dictionary holds it. */
export const INSPECT_BUSY =
  "InDesign's script engine is busy (a console command or the dictionary); try again shortly.";

export async function inspect(
  req: AgentToolArgs["inspect"],
  run: (r: InspectRequest) => Promise<DictionaryOutcome>,
): Promise<{ inspection: AgentInspection } | { error: string }> {
  const out = await run({
    target: req.target,
    property: req.property,
    offset: req.offset ?? 0,
    limit: req.limit ?? INSPECT_PAGE_DEFAULT,
  });
  if (!out.ok) return { error: out.busy ? INSPECT_BUSY : out.message };
  const inspection = toInspection(out.data);
  return inspection
    ? { inspection }
    : { error: "The inspect engine sent an answer that is not an inspection" };
}
