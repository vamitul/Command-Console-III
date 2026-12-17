import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Member } from "../../../../types/dictionary";
import type { Location } from "./model";

export function flipped<T>(set: Set<T>, key: T): Set<T> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

export function useOpenMember(loc: Location) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const target = useRef<HTMLDivElement | null>(null);
  const pending = useRef<string | undefined>(undefined);
  useEffect(() => {
    pending.current = loc.member;
    setOpen(loc.member ? new Set([loc.member]) : new Set());
  }, [loc.cls, loc.member]);
  // After every render, not on a timer: the row exists once its section has unfolded and the
  // filter let it through, which may take renders of their own.
  useLayoutEffect(() => {
    const name = pending.current;
    const row = target.current;
    if (name === undefined || !row || !open.has(name)) return;
    pending.current = undefined;
    if (typeof row.scrollIntoView === "function") row.scrollIntoView({ block: "center" });
  });
  const toggle = (name: string) => setOpen((s) => flipped(s, name));
  return { open, toggle, target };
}

/** The member filter, by name; the class page is keyed by class, so it resets with it (CC3-F58 defect 13). */
export function useMemberFilter() {
  const [filter, setFilter] = useState("");
  const f = filter.trim().toLowerCase();
  const match = (m: Member) => !f || m.name.toLowerCase().includes(f);
  return { filter, setFilter, match };
}
