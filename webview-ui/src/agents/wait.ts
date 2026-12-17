import type { AgentContext } from "../../../types/messages";

/**
 * A script's own selection raises the same event as the user's, so events while a run or
 * host call is going, and for SETTLE_MS after one ends, are taken as its own and never end the wait
 * (CC3-T101).
 */

export const SETTLE_MS = 750;

export type WaitAnswer =
  | {
      selected: true;
      /** The document the selection is in: the active one. */
      document: { name: string; specifier: string | null } | null;
      selection: AgentContext["selection"];
    }
  | { selected: false; reason: "timeout" | "cancelled" };

export function selectionAnswer(context: AgentContext): WaitAnswer | null {
  if (context.selection.total === 0) return null;
  const active = context.documents.find((d) => d.active);
  return {
    selected: true,
    document: active ? { name: active.name, specifier: active.specifier } : null,
    selection: context.selection,
  };
}

export function isUsersEvent(busy: boolean, lastBusyEnd: number, now: number): boolean {
  return !busy && now - lastBusyEnd >= SETTLE_MS;
}
