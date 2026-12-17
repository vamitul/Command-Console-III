import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { IconClose, IconLevelError, IconLevelLog } from "./icons";
import { TOAST_TEXT } from "./toasts";
import type { ShownToast } from "../../hooks/useToasts";

export const TOAST_MS = 8000;
export const TOAST_EXIT_MS = 200;

const reducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * It drains for TOAST_MS along its bottom edge; the pointer on it pauses the drain. With reduced
 * motion nothing moves and it stays until closed. Every way out fades first, then calls back
 * (CC3-T54). The action button shows only when `onAction` is given.
 */
export function Toast({
  toast,
  onClose,
  onHide,
  onAction,
}: {
  toast: ShownToast;
  onClose: () => void;
  onHide: () => void;
  onAction?: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const [paused, setPaused] = useState(false);
  const still = useRef(reducedMotion()).current;
  const remaining = useRef(TOAST_MS);
  const startedAt = useRef(0);
  const exit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const leave = (then: () => void) => {
    if (exit.current !== undefined) return;
    if (still) {
      then();
      return;
    }
    setLeaving(true);
    exit.current = setTimeout(then, TOAST_EXIT_MS);
  };
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });

  // A (re)start: full time again, and a repeat while fading out cancels the fade.
  useEffect(() => {
    remaining.current = TOAST_MS;
    setLeaving(false);
    return () => {
      clearTimeout(exit.current);
      exit.current = undefined;
    };
  }, [toast.key]);

  // The timer runs only while nothing holds the toast; a pause keeps what was left.
  useEffect(() => {
    if (still || paused) return;
    startedAt.current = Date.now();
    const timer = setTimeout(() => leaveRef.current(onClose), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= Date.now() - startedAt.current;
    };
  }, [toast.key, paused, still, onClose]);

  const text = TOAST_TEXT[toast.id];
  const body = typeof text.body === "function" ? text.body(toast.note) : text.body;
  return (
    <div
      role="status"
      aria-live="polite"
      data-toast={toast.id}
      data-toast-count={toast.count}
      data-leaving={leaving || undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={cn(
        "absolute top-gui-lg inset-x-gui-lg mx-auto max-w-90 z-20 overflow-hidden pointer-events-auto",
        "rounded-md border bg-widget-background-600/70 backdrop-blur-sm shadow-lg",
        "font-sans text-sm text-text-500",
        text.error ? "border-error-500" : "border-accent-500",
        leaving ? "toast-out" : "toast-in",
      )}
    >
      <div className="flex items-start gap-gui-md pl-gui-lg pr-gui-md pt-gui-lg">
        {text.error ? (
          <IconLevelError className="text-base text-error-500 shrink-0 mt-px" />
        ) : (
          <IconLevelLog className="text-base text-accent-500 shrink-0 mt-px" />
        )}
        <div className="flex-1 min-w-0">{body}</div>
        {toast.count > 1 && (
          <span
            data-part="toast-count"
            className="shrink-0 mt-px rounded-lg px-gui-md text-2xs leading-4 tabular-nums bg-accent-600 text-on-accent-500"
          >
            ×{toast.count}
          </span>
        )}
        <button
          type="button"
          title="Close"
          onClick={() => leave(onClose)}
          className="shrink-0 w-5 h-5 flex items-center justify-center rounded-xs text-text-600
            hover:text-text-500 hover:bg-widget-background-500"
        >
          <IconClose className="text-xs" />
        </button>
      </div>
      <div className="flex justify-end items-center gap-gui-md px-gui-md pt-gui-xs pb-gui-md">
        {!text.always && (
          <button
            type="button"
            onClick={() => leave(onHide)}
            className="text-xs px-gui-sm rounded-xs underline underline-offset-2 text-text-600
            hover:text-text-500 hover:bg-widget-background-500"
          >
            Don’t show again
          </button>
        )}
        {text.action && onAction && (
          <button
            type="button"
            data-part="toast-action"
            onClick={() => leave(onAction)}
            className="text-xs px-gui-lg py-gui-xs rounded-xs bg-accent-600 text-on-accent-500 hover:bg-accent-hover-600"
          >
            {text.action}
          </button>
        )}
      </div>
      {!still && (
        <div className="absolute inset-x-0 bottom-0 h-0.75">
          <i
            key={toast.key}
            data-part="toast-drain"
            className={cn(
              "toast-drain block h-full",
              text.error ? "bg-error-500" : "bg-accent-500",
            )}
            style={{
              animationDuration: `${TOAST_MS}ms`,
              animationPlayState: paused ? "paused" : "running",
            }}
          />
        </div>
      )}
    </div>
  );
}
