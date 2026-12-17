import { useCallback, useEffect, useReducer, useRef } from "react";
import type { ToastId } from "../../../types/messages";
import { TOAST_TEXT } from "../components/console/toasts";

/**
 * One toast is shown at a time. Raising the shown one again counts up and restarts it.
 * Any other waits in the queue, once. Generic, so that the reducer's test can use any ids.
 */
export interface ShownToast<Id extends string = ToastId> {
  id: Id;
  /** How many times it was raised while shown. */
  count: number;
  /** Changes on every start, which restarts the timer and the drain bar. */
  key: number;
  /** A detail such as a copy's size, from the latest raise. */
  note?: string;
}

export interface ToastState<Id extends string = ToastId> {
  current: ShownToast<Id> | null;
  queue: Id[];
  seq: number;
  notes?: Partial<Record<Id, string>>;
}

export type ToastAction<Id extends string = ToastId> =
  | { type: "show"; id: Id; note?: string }
  | { type: "dismiss" }
  | { type: "drop"; id: Id };

export const emptyToasts: ToastState<never> = { current: null, queue: [], seq: 0 };

export function toastReducer<Id extends string>(
  state: ToastState<Id>,
  action: ToastAction<Id>,
): ToastState<Id> {
  const seq = state.seq + 1;
  switch (action.type) {
    case "show": {
      const { current, queue } = state;
      const { id, note } = action;
      if (current?.id === id) {
        return { ...state, seq, current: { id, count: current.count + 1, key: seq, note } };
      }
      const notes = note === undefined ? state.notes : { ...state.notes, [id]: note };
      if (queue.includes(id)) return notes === state.notes ? state : { ...state, notes };
      if (current) return { ...state, notes, queue: [...queue, id] };
      return { ...state, seq, current: { id, count: 1, key: seq, note } };
    }
    case "dismiss": {
      if (!state.current) return state;
      const [next, ...rest] = state.queue;
      if (next === undefined) return { ...state, seq, queue: rest, current: null };
      const notes: Partial<Record<Id, string>> = { ...state.notes };
      const note = notes[next];
      delete notes[next];
      return {
        seq,
        queue: rest,
        notes,
        current: { id: next, count: 1, key: seq, note },
      };
    }
    case "drop": {
      const queue = state.queue.filter((id) => id !== action.id);
      if (state.current?.id === action.id)
        return toastReducer({ ...state, queue }, { type: "dismiss" });
      return queue.length === state.queue.length ? state : { ...state, queue };
    }
  }
}

/**
 * A hidden id is also dropped from the screen and the queue. `show` is stable, so a bridge receiver
 * registered once can hold it.
 */
export function useToasts(hidden: ToastId[] = []) {
  const [state, dispatch] = useReducer(toastReducer<ToastId>, emptyToasts as ToastState);
  const hiddenRef = useRef(hidden);
  useEffect(() => {
    hiddenRef.current = hidden;
    for (const id of hidden) if (!TOAST_TEXT[id]?.always) dispatch({ type: "drop", id });
  }, [hidden]);

  // An `always` toast shows even when an old hidden list names it.
  const show = useCallback((id: ToastId, note?: string) => {
    if (TOAST_TEXT[id]?.always || !hiddenRef.current.includes(id))
      dispatch({ type: "show", id, note });
  }, []);
  const dismiss = useCallback(() => dispatch({ type: "dismiss" }), []);

  return { current: state.current, show, dismiss };
}
