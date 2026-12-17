/**
 * `uxpAllowInspector` stays true, so the webview has its own menu everywhere: Back, Refresh (it
 * reloads the panel), Save as, Print. The page stops it everywhere but in text inputs, which keep
 * their editing menu.
 */

const TEXT_TYPES = new Set(["", "text", "search", "number", "email", "url", "password", "tel"]);

export function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return TEXT_TYPES.has(target.type.toLowerCase());
  // The nearest one decides: a non-editable island inside an editable area is not a text input.
  const editable = target.closest("[contenteditable]");
  return editable !== null && editable.getAttribute("contenteditable") !== "false";
}

export function installContextMenuGuard(doc: Document = document): () => void {
  const guard = (e: Event) => {
    try {
      if (!isTextInput(e.target)) e.preventDefault();
    } catch {
      // Never let a listener throw.
    }
  };
  doc.addEventListener("contextmenu", guard);
  return () => doc.removeEventListener("contextmenu", guard);
}
