/**
 * App.tsx owns the one SELECTION_CHANGED receiver the bridge allows and passes every event here: a
 * second click on another frame of the same class keeps the label the same, so a state value would
 * miss it.
 */

type Listener = (label: string | null) => void;
const listeners = new Set<Listener>();

export function onSelection(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A listener that throws is skipped. */
export function notifySelection(label: string | null): void {
  for (const l of [...listeners]) {
    try {
      l(label);
    } catch (e) {
      console.warn("[cc3] A selection listener failed:", e);
    }
  }
}
