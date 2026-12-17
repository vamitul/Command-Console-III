import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { IconChevronDown, IconChevronUp } from "../console/icons";

/** A held chevron repeats after this delay, then once per interval, as in InDesign. */
export const REPEAT_DELAY_MS = 400;
export const REPEAT_INTERVAL_MS = 60;

/**
 * Used instead of the browser's number input, because WebView2 draws that one's spinner light in
 * every theme.
 *
 * Typing only changes a draft, which commits on blur or Enter. `normalize` turns the
 * draft into a valid value, and `onCommit` is called only when the value changed. A blank or
 * non-numeric draft reverts. A step with a chevron or an arrow key commits at once, and Shift makes
 * it ten steps.
 */
export function NumberField({
  label,
  title,
  value,
  min,
  max,
  step,
  unit,
  normalize,
  onCommit,
  className,
}: {
  label: string;
  title?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  normalize: (raw: string) => number;
  onCommit: (next: number) => void;
  /** For the input, to set its width: "w-14". */
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const id = useId();

  const clamp = (n: number) => Math.min(max, Math.max(min, n));

  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft.trim() === "" || !Number.isFinite(Number(draft))) return;
    const next = normalize(draft);
    if (next !== value) onCommit(next);
  };

  // A held chevron steps from this ref, because the parent may not render between two ticks.
  const current = useRef(value);
  current.current = value;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const stopHold = useRef<(() => void) | null>(null);
  useEffect(() => () => stopHold.current?.(), []);

  const stepBy = (dir: 1 | -1, shift: boolean): boolean => {
    const next = clamp(current.current + dir * step * (shift ? 10 : 1));
    if (next === current.current) return false;
    current.current = next;
    setDraft(null);
    onCommitRef.current(next);
    return true;
  };

  const startHold = (dir: 1 | -1, shift: boolean) => {
    stopHold.current?.();
    current.current = value;
    if (!stepBy(dir, shift)) return;
    let interval: ReturnType<typeof setInterval> | undefined;
    const delay = setTimeout(() => {
      interval = setInterval(() => {
        if (!stepBy(dir, shift)) stop();
      }, REPEAT_INTERVAL_MS);
    }, REPEAT_DELAY_MS);
    const stop = () => {
      clearTimeout(delay);
      clearInterval(interval);
      document.removeEventListener("pointerup", stop);
      document.removeEventListener("pointercancel", stop);
      stopHold.current = null;
    };
    document.addEventListener("pointerup", stop);
    document.addEventListener("pointercancel", stop);
    stopHold.current = stop;
  };

  // Steps from the draft if it is a valid number, and from the stored value otherwise.
  const stepFromKey = (dir: 1 | -1, shift: boolean) => {
    current.current =
      draft !== null && draft.trim() !== "" && Number.isFinite(Number(draft))
        ? normalize(draft)
        : value;
    if (!stepBy(dir, shift)) setDraft(null);
  };

  const chevron = (dir: 1 | -1) => {
    const atBound = dir === 1 ? value >= max : value <= min;
    const Chevron = dir === 1 ? IconChevronUp : IconChevronDown;
    return (
      <button
        type="button"
        tabIndex={-1}
        aria-label={`${dir === 1 ? "Increase" : "Decrease"} ${label}`}
        data-step={dir === 1 ? "up" : "down"}
        disabled={atBound}
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (!(e.button > 0)) startHold(dir, e.shiftKey);
        }}
        className={cn(
          "flex-1 min-h-0 w-full flex items-center justify-center text-text-600",
          "hover:bg-widget-background-500 hover:text-text-800 disabled:opacity-30 disabled:pointer-events-none",
        )}
      >
        <Chevron className="w-2 h-2" />
      </button>
    );
  };

  // The label does not wrap the field, because then it would label the first chevron and its text
  // would include the unit.
  return (
    <div className="flex items-center gap-gui-sm text-2xs text-text-600" title={title}>
      <label htmlFor={id}>{label}</label>
      <span
        className={cn(
          "flex items-stretch h-[1.375rem] bg-widget-background-600 border border-widget-border-500",
          "rounded-sm shadow-inner focus-within:border-accent-500",
        )}
      >
        <span className="flex flex-col w-4 border-r border-widget-border-500">
          {chevron(1)}
          {chevron(-1)}
        </span>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          role="spinbutton"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              if (draft === null) return; // no draft to drop, so a dialog can use it as Cancel
              e.preventDefault();
              e.stopPropagation();
              setDraft(null);
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              stepFromKey(e.key === "ArrowUp" ? 1 : -1, e.shiftKey);
            }
          }}
          className={cn(
            "bg-transparent text-text-500 px-gui-sm min-w-0 focus:outline-none",
            className,
          )}
        />
        {unit && (
          <span className="flex items-center pr-gui-sm text-text-600" aria-hidden="true">
            {unit}
          </span>
        )}
      </span>
    </div>
  );
}
