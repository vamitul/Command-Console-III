import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DictionaryStatusMessage } from "../../../../types/messages";

interface Props {
  status: DictionaryStatusMessage | null;
  readError: string | null;
  onRetry: () => void;
  onRegenerate: () => void;
  onShown?: (shown: boolean) => void;
}

/**
 * It covers the whole panel, Console included, with the progress as classes read. A failure stays
 * until closed, with a way to try again. The quick check at panel load shows nothing. It takes
 * focus, the panel under it is inert, and Escape closes a failure.
 */
export function dictionaryFailure({
  status,
  readError,
  onRetry,
  onRegenerate,
}: Pick<Props, "status" | "readError" | "onRetry" | "onRegenerate">) {
  return status?.state === "failed"
    ? { text: status.message, action: "Retry", run: onRetry }
    : readError !== null
      ? { text: readError, action: "Generate again", run: onRegenerate }
      : null;
}

export function DictionaryOverlay({ status, readError, onRetry, onRegenerate, onShown }: Props) {
  const failure = dictionaryFailure({ status, readError, onRetry, onRegenerate });
  const [closed, setClosed] = useState<string | null>(null);
  // A new failure shows again, even after an earlier one was closed.
  useEffect(() => {
    if (failure === null) setClosed(null);
  }, [failure]);
  const generating = status?.state === "generating";
  const failed = !generating && failure !== null && closed !== failure.text;
  const shown = generating || failed;
  // A layout effect: the panel stops being inert in the same task as the overlay goes.
  useLayoutEffect(() => {
    onShown?.(shown);
  }, [shown, onShown]);

  if (status?.state === "generating") {
    const pct = status.total > 0 ? Math.round((status.done / status.total) * 100) : 0;
    return (
      <Shell busy>
        <h2 className="text-sm font-semibold text-text-500">Generating the scripting dictionary</h2>
        <p className="text-xs text-text-600">
          InDesign's scripting dictionary is read once for each InDesign version, and again after a
          plugin is installed or removed. The panel is ready when it is done.
        </p>
        <div
          role="progressbar"
          aria-label="Classes read"
          aria-valuemin={0}
          aria-valuemax={status.total}
          aria-valuenow={status.done}
          className="h-1.5 w-full overflow-hidden rounded-xs bg-widget-background-500"
        >
          <span
            className="block h-full bg-accent-500 transition-[width]"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-xs tabular-nums text-text-600">
          {status.done.toLocaleString("en-US")} of {status.total.toLocaleString("en-US")} classes
        </p>
      </Shell>
    );
  }

  if (failure !== null && failed) {
    return (
      <Shell onEscape={() => setClosed(failure.text)}>
        <h2 className="text-sm font-semibold text-error-500">
          The scripting dictionary could not be generated
        </h2>
        <p className="text-xs text-text-600 break-words">{failure.text}</p>
        <div className="flex justify-end gap-gui-md">
          <button
            type="button"
            className="text-xs px-gui-lg py-gui-xs rounded-xs border border-border-500 text-text-500 hover:bg-panel-background-600"
            onClick={() => setClosed(failure.text)}
          >
            Close
          </button>
          <button
            type="button"
            data-autofocus
            className="text-xs px-gui-lg py-gui-xs rounded-xs bg-accent-600 text-on-accent-500 hover:bg-accent-hover-600"
            onClick={failure.run}
          >
            {failure.action}
          </button>
        </div>
      </Shell>
    );
  }

  return null;
}

function Shell({
  busy = false,
  onEscape,
  children,
}: {
  busy?: boolean;
  onEscape?: () => void;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    (el?.querySelector<HTMLElement>("[data-autofocus]") ?? el)?.focus();
  }, [busy]);
  return (
    <div
      ref={box}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-panel-background-600/80 p-gui-xl outline-none"
      role="dialog"
      aria-modal="true"
      aria-label="Scripting dictionary"
      aria-busy={busy}
      onKeyDown={(e) => {
        if (e.key === "Escape" && onEscape) {
          e.preventDefault();
          onEscape();
        }
      }}
    >
      <div className="flex w-full max-w-80 flex-col gap-gui-lg rounded-sm border border-border-500 bg-panel-background-500 p-gui-xl shadow-lg">
        {children}
      </div>
    </div>
  );
}
