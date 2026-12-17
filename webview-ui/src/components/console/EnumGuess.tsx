import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { consoleType, LinkTabStops, placeCard, type CardPlace } from "./InspectorLink";

/**
 * Lists the candidates, likeliest first, with the pick marked. The list takes focus when
 * it opens. A click or focus outside, Escape, a scroll of the output or a resize closes it
 * (CC3-T168).
 */
export function EnumGuess({
  pick,
  rest,
  renderName,
}: {
  pick: string;
  rest: readonly string[];
  renderName: (name: string) => ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<{ at: DOMRect; type: CSSProperties } | null>(null);
  const close = () => setOpen(null);
  const others = rest.length === 1 ? "1 other" : `${rest.length} others`;
  return (
    <>
      <button
        ref={button}
        type="button"
        data-enum-more
        aria-expanded={open !== null}
        aria-haspopup="dialog"
        onClick={(e) => {
          e.stopPropagation();
          const el = button.current;
          setOpen((v) =>
            v === null && el ? { at: el.getBoundingClientRect(), type: consoleType(el) } : null,
          );
        }}
        // A margin, not a space, so the value's dotted underline stops at the pick.
        className="ml-[1ch] px-gui-sm font-normal not-italic no-underline text-text-600 cursor-pointer
          rounded-xs bg-widget-background-500 hover:bg-selected-500 hover:text-text-500"
      >
        or {others} ▾
      </button>
      {open &&
        createPortal(
          <GuessList
            at={open.at}
            type={open.type}
            names={[pick, ...rest]}
            button={button}
            renderName={renderName}
            onClose={close}
          />,
          document.body,
        )}
    </>
  );
}

function GuessList({
  at,
  type,
  names,
  button,
  renderName,
  onClose,
}: {
  at: DOMRect;
  type: CSSProperties;
  names: readonly string[];
  button: React.RefObject<HTMLButtonElement | null>;
  renderName: (name: string) => ReactNode;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CardPlace | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setPlace(placeCard(at, el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight));
  }, [at]);
  // The list is portalled to <body>, so Tab from the button would not reach it.
  useEffect(() => {
    const el = box.current;
    (el?.querySelector<HTMLElement>("[data-inspector-link]") ?? el)?.focus();
  }, []);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // The button toggles the list itself, so it counts as inside, and so does a link's hover card.
  const inside = (t: EventTarget | null) =>
    t instanceof Node &&
    (box.current?.contains(t) ||
      button.current?.contains(t) ||
      (t instanceof Element && t.closest('[data-part="hover-card"]') !== null));
  const insideRef = useRef(inside);
  insideRef.current = inside;
  useEffect(() => {
    const inside = (t: EventTarget | null) => insideRef.current(t);
    const onDown = (e: PointerEvent) => !inside(e.target) && closeRef.current();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      closeRef.current();
      button.current?.focus();
    };
    const onScroll = (e: Event) => !inside(e.target) && closeRef.current();
    const onResize = () => closeRef.current();
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [button]);

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={`${names.length} enums share this value`}
      data-part="enum-guess"
      data-side={place?.side}
      tabIndex={-1}
      // A null relatedTarget means that the focus left the webview. The list stays open then.
      onBlur={(e) => {
        if (e.relatedTarget !== null && !inside(e.relatedTarget)) onClose();
      }}
      // React events bubble through the portal to the value's row, which must not react to them.
      onClick={(e) => e.stopPropagation()}
      onClickCapture={(e) => {
        if ((e.target as Element).closest?.("[data-inspector-link]")) onClose();
      }}
      style={{
        ...type,
        ...(place
          ? { left: place.left, top: place.top }
          : { left: 0, top: 0, visibility: "hidden" }),
      }}
      className="console-scale fixed z-40 flex flex-col w-[min(24em,calc(100vw-16px))]
        max-h-[min(18em,calc(100vh-24px))] rounded-sm border border-accent-500 bg-widget-background-600
        shadow-card text-xs text-text-500 font-sans"
    >
      {place && (
        <div
          aria-hidden
          style={{ left: place.arrowX }}
          className={cn(
            "absolute size-2.5 -translate-x-1/2 rotate-45 bg-widget-background-600 border-accent-500",
            place.side === "above"
              ? "-bottom-[5.5px] border-r border-b"
              : "-top-[5.5px] border-l border-t",
          )}
        />
      )}
      <div className="flex items-baseline gap-gui-md px-gui-lg pt-gui-md">
        <span className="font-bold">A guess</span>
        <span className="ml-auto shrink-0 text-text-700">likeliest first</span>
      </div>
      <ul className="flex-1 min-h-0 overflow-y-auto px-gui-lg py-gui-sm font-mono text-value-enum">
        {names.map((name, i) => (
          <li
            key={name}
            aria-current={i === 0 ? "true" : undefined}
            className="flex items-baseline gap-gui-sm wrap-anywhere"
          >
            <span aria-hidden className="w-[1em] shrink-0 text-text-600">
              {i === 0 ? "●" : ""}
            </span>
            <LinkTabStops value>{renderName(name)}</LinkTabStops>
          </li>
        ))}
      </ul>
    </div>
  );
}
