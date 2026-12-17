import { CommClientBridge } from "./comm-bridge";
import type { ID_to_UI, UI_to_ID } from "../../../types/messages";

/**
 * The transport destructures `ev.data` of every window message, so a null or undefined one would
 * throw inside its listener. It is not ours to edit: this capture-phase listener runs
 * first and stops such a message.
 */
window.addEventListener(
  "message",
  (ev: MessageEvent) => {
    if (ev.data === null || ev.data === undefined) ev.stopImmediatePropagation();
  },
  true,
);

/**
 * The bridge holds one handler per action key, so a single instance keeps registration ownership
 * unambiguous.
 */
export const bridge = new CommClientBridge<ID_to_UI, UI_to_ID>();
