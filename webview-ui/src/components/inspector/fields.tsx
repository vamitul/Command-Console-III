import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { IconClose } from "../console/icons";
import { IconSearch, useInspector, useSelectOnFocus } from "./chrome";
import { search, type Hit, type Location } from "./model";
import { ArgList, firstSentence } from "./members";
import { KindGlyph, PlainHelp } from "./types";

export const fieldClass =
  "w-full min-w-0 bg-widget-background-500 border border-widget-border-500 rounded-xs " +
  "px-gui-md py-px text-sm text-text-500 outline-none focus:border-accent-500";

/** A mouse press on it does not take the focus from the field. */
function ClearButton({ onClear }: { onClear: () => void }) {
  return (
    <button
      type="button"
      title="Clear"
      aria-label="Clear"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClear}
      className="absolute right-gui-xs top-1/2 -translate-y-1/2 flex items-center justify-center
        w-[1.4em] h-[1.4em] rounded-xs text-xs text-text-700 hover:text-text-500 hover:bg-widget-background-600"
    >
      <IconClose />
    </button>
  );
}

export function FilterField({
  value,
  onChange,
  title,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  title: string;
  className?: string;
}) {
  const select = useSelectOnFocus();
  const input = useRef<HTMLInputElement>(null);
  return (
    <label className={cn("relative flex items-center min-w-0", className)} title={title}>
      <IconSearch className="absolute left-gui-md text-xs text-text-700 pointer-events-none" />
      <input
        ref={input}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.stopPropagation();
            onChange("");
          }
        }}
        aria-label={title}
        spellCheck={false}
        {...select}
        className={cn(fieldClass, "pl-[1.9em] pr-[1.7em] font-mono")}
      />
      {value && (
        <ClearButton
          onClear={() => {
            onChange("");
            input.current?.focus();
          }}
        />
      )}
    </label>
  );
}

/**
 * Does not use the full signature: its return type would sit between the class and the member and
 * look like part of the path, and its type links would sit inside a row that is itself clickable.
 */
function HitRow({ hit, active }: { hit: Hit; active: boolean }) {
  const { member, cls, excerpt } = hit;
  return (
    <div
      className={cn(
        "flex items-baseline gap-gui-md px-gui-md py-[calc(3*var(--scale))]",
        active && "bg-selected-500",
      )}
    >
      <KindGlyph kind={cls.kind} />
      <div className="flex-1 min-w-0">
        <div className="font-mono [overflow-wrap:anywhere]">
          {member ? (
            <>
              <span className="text-text-700">{cls.name}.</span>
              <wbr />
              <span className="text-text-500">{member.name}</span>
              <ArgList member={member} />
            </>
          ) : (
            <span className="text-text-500">{cls.name}</span>
          )}
        </div>
        <div className="text-xs text-text-700">
          {excerpt ? `…${excerpt}…` : <PlainHelp text={firstSentence(member ?? cls)} />}
        </div>
      </div>
    </div>
  );
}

/**
 * Finds a class, a `Class.member` or a member alone. `type:` and `help:` work when advanced search
 * is on.
 */
export function JumpField({
  inputRef,
  onPicked,
  current,
  className,
}: {
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onPicked?: () => void;
  current?: string;
  className?: string;
}) {
  const { model, prefs, nav } = useInspector();
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(0);
  const select = useSelectOnFocus();
  const hits = useMemo(() => search(model, q, prefs.advancedSearch), [model, q, prefs]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => setActive(0), [q]);
  // Only a key press scrolls the list to the highlight. If hovering a half-hidden row scrolled it,
  // another row would move under the pointer.
  const byKey = useRef(false);
  useEffect(() => {
    if (!byKey.current) return;
    byKey.current = false;
    listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelBlur = () => {
    if (blurTimer.current !== null) clearTimeout(blurTimer.current);
    blurTimer.current = null;
  };
  useEffect(() => cancelBlur, []);
  const pick = (loc: Location) => {
    nav.go(loc);
    setQ("");
    // Without waiting for the blur's delay, during which the field would be blank.
    setFocused(false);
    onPicked?.();
    inputRef?.current?.blur();
  };
  const open = focused && typed && hits.length > 0;
  return (
    <div className={cn("relative min-w-0", className)}>
      <IconSearch className="absolute left-gui-md top-1/2 -translate-y-1/2 text-xs text-text-700 pointer-events-none" />
      <input
        ref={inputRef}
        value={focused ? q : (current ?? q)}
        spellCheck={false}
        aria-label="Go to a class or member"
        title={
          "Go to a class or member: TextFrame, tf, TextFrame.contents, contents" +
          (prefs.advancedSearch ? "; type:Swatch, help:baseline" : "")
        }
        onFocus={(e) => {
          cancelBlur();
          setQ(current ?? q);
          setTyped(false);
          setFocused(true);
          select.onFocus(e);
        }}
        onMouseUp={select.onMouseUp}
        onBlur={() => {
          blurTimer.current = setTimeout(() => setFocused(false), 120);
        }}
        onChange={(e) => {
          setQ(e.target.value);
          setTyped(true);
        }}
        onKeyDown={(e) => {
          // Focus fills the field with the current class, so there are hits before the list shows.
          // Enter would jump to one that nobody saw.
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter")) return;
          // Never below 0, because Enter would crash on an index of -1.
          if (e.key === "ArrowDown") {
            byKey.current = true;
            setActive((a) => Math.max(0, Math.min(hits.length - 1, a + 1)));
          } else if (e.key === "ArrowUp") {
            byKey.current = true;
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Enter")
            // Clamped, because a settings change can leave fewer hits than the highlight's index.
            pick(hits[Math.max(0, Math.min(active, hits.length - 1))].loc);
          else if (e.key === "Escape") {
            setQ("");
            e.currentTarget.blur();
          } else return;
          e.preventDefault();
        }}
        className={cn(
          fieldClass,
          "pl-[1.9em] pr-[1.7em] font-mono",
          !focused && current && "text-text-600",
        )}
      />
      {/* Without focus the field shows the current class, and there is nothing to clear. */}
      {focused && q && (
        <ClearButton
          onClear={() => {
            // Focus first, because it fills the field with the current class.
            inputRef?.current?.focus();
            setQ("");
            setTyped(true);
          }}
        />
      )}
      {open && (
        <div
          ref={listRef}
          role="listbox"
          aria-label="Matches"
          className={cn(
            "max-h-[60vh] overflow-y-auto overflow-x-hidden bg-widget-background-500 border border-widget-border-500 rounded-xs py-gui-xs",
            "absolute z-20 left-0 right-0 mt-px shadow-lg",
          )}
        >
          {hits.map((h, i) => (
            <div
              key={`${h.loc.cls}.${h.loc.member ?? ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(h.loc);
              }}
              onMouseEnter={() => {
                byKey.current = false;
                setActive(i);
              }}
              className="cursor-pointer"
            >
              <HitRow hit={h} active={i === active} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
