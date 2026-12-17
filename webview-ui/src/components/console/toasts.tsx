import type { ReactNode } from "react";
import type { ToastId } from "../../../../types/messages";

/**
 * `label` names it where Settings lists the hidden ones; `action` labels the toast's one button,
 * which its owner runs. `body` may be a function of the showing's note (a copy's size,
 * CC3-T55). `always`: it cannot be silenced, so it has no "Don't show again"; `error`: it reports a
 * failure, in the error colours.
 */
export const TOAST_TEXT: Record<
  ToastId,
  {
    label: string;
    body: ReactNode | ((note?: string) => ReactNode);
    action?: string;
    always?: true;
    error?: true;
  }
> = {
  "uxp-returned-promise": {
    label: "A command returns a promise",
    body: (
      <>
        Your command returns a promise — did you mean to{" "}
        <code className="font-mono text-accent-500">await</code> it?
      </>
    ),
  },
  "uxp-no-session-memory": {
    label: "$M on the UXP engine",
    body: (
      <>
        <code className="font-mono text-accent-500">$M</code> is not kept on the UXP engine: it
        starts empty on every command, and what you store in it is gone when the command ends. Use
        the ExtendScript engine for values that must last between commands.
      </>
    ),
  },
  "enum-guessed": {
    label: "An enum value is a guess",
    body: (
      <>
        Several enums share this value, and your command does not say which one it was read from, so
        the console guessed: the guess is in <em>italics</em>. Click{" "}
        <span className="font-mono">or N others ▾</span> for every candidate. Read the value from
        its property (<code className="font-mono text-accent-500">obj.prop</code>) for the exact
        one.
      </>
    ),
  },
  "dictionary-stale": {
    label: "InDesign's DOM has changed",
    body: (
      <>
        InDesign's DOM seems to have been updated since the Inspector's data was generated. Update
        it now? It takes a few seconds, and the panel waits meanwhile.
      </>
    ),
    action: "Update now",
  },
  copied: {
    label: "Copied",
    body: (note) => (note ? <>Copied ({note}).</> : <>Copied.</>),
  },
  "copied-incomplete": {
    label: "Copied — incomplete",
    body: (note) => (
      <>Copied — incomplete: parts deeper than Max depth{note ? ` (${note})` : ""} were not sent.</>
    ),
  },
  "copy-failed": {
    label: "Copying failed",
    body: <>Copying failed: the clipboard did not take the text.</>,
    always: true,
    error: true,
  },
};
