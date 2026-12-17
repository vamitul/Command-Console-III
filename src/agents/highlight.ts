import type { AgentHighlight, AgentToolArgs } from "../../types/messages";
import type { DictionaryOutcome } from "../console/run-script";
import { INSPECT_BUSY } from "./inspect";
import { isObject as isObj, isString as isStr } from "../../types/guards";

/**
 * The highlight engine selects or shows; this side checks what comes back,
 * then fits the window from UXP: Fit Selection in Window for a selection, the window's
 * own fit for a page or spread. An ExtendScript menu invoke can leave the panel waiting,
 * so the zoom is never the engine's.
 */

export const FIT_SELECTION = 118790;

const KINDS: readonly AgentHighlight["kind"][] = ["item", "text", "page", "spread", "document"];

export function toHighlight(v: unknown): Shown | null {
  if (!isObj(v) || !isObj(v.document) || !isObj(v.target)) return null;
  const { document: d, target: t } = v;
  if (!isStr(d.name) || !(d.specifier === null || isStr(d.specifier))) return null;
  if (!isStr(t.constructorName) || !isStr(t.specifier) || t.specifier === "") return null;
  if (!KINDS.includes(v.kind as AgentHighlight["kind"])) return null;
  if (typeof v.selected !== "boolean") return null;
  if (!(v.page === null || isStr(v.page))) return null;
  if (v.reason !== undefined && !isStr(v.reason)) return null;
  return {
    document: { name: d.name, specifier: d.specifier },
    target: { constructorName: t.constructorName, specifier: t.specifier },
    kind: v.kind as AgentHighlight["kind"],
    selected: v.selected,
    ...(v.reason !== undefined ? { reason: v.reason as string } : {}),
    page: v.page as string | null,
  };
}

type Dom = Record<string, any>;

const read = <T>(f: () => T): T | undefined => {
  try {
    return f();
  } catch {
    return undefined;
  }
};

export interface ZoomFits {
  page: unknown;
  spread: unknown;
}

type Shown = Omit<AgentHighlight, "zoomed" | "zoom">;
export type Zoom = (h: Shown, fit: boolean) => { zoomed: boolean; zoom: number | null };

/** Never throws: a fit that fails leaves the window as the engine left it. */
export function fitWindow(
  app: Dom,
  fits: ZoomFits,
  h: Shown,
  fit: boolean,
): { zoomed: boolean; zoom: number | null } {
  let zoomed = false;
  const win = read(() => app.activeWindow) as Dom | undefined;
  if (!fit) {
  } else if (h.kind === "page" || h.kind === "spread") {
    if (win && typeof win.zoom === "function")
      zoomed = read(() => (win.zoom(h.kind === "page" ? fits.page : fits.spread), true)) === true;
  } else if (h.selected) {
    const action = read(() => app.menuActions.itemByID(FIT_SELECTION)) as Dom | undefined;
    // Disabled for overset text and with nothing selected: asked, never thrown at.
    if (action && read(() => action.isValid) === true && read(() => action.enabled) === true)
      zoomed = read(() => (action.invoke(), true)) === true;
  }
  const z = read(() => win?.zoomPercentage);
  return { zoomed, zoom: typeof z === "number" && Number.isFinite(z) ? Math.round(z) : null };
}

export async function highlight(
  req: AgentToolArgs["highlight"],
  run: (target: string) => Promise<DictionaryOutcome>,
  zoom: Zoom,
): Promise<{ highlight: AgentHighlight } | { error: string }> {
  const out = await run(req.target);
  if (!out.ok) return { error: out.busy ? INSPECT_BUSY : out.message };
  const h = toHighlight(out.data);
  if (h === null) return { error: "The highlight engine sent an answer that is not a highlight" };
  return { highlight: { ...h, ...zoom(h, req.zoom !== false) } };
}
