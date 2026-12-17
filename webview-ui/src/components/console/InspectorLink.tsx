import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import type { DictClass, HelpText, Member, TypeInfo, TypeRef } from "../../../../types/dictionary";
import { sectionsOf, type Location } from "../inspector/model";
import { HelpParts, typeText } from "../inspector/types";

/**
 * A plain click opens the Inspector, never a chord. Hover or focus shows a summary card
 * after a short delay. A name that the dictionary lacks stays plain text.
 */

export interface InspectorLinks {
  classes: ReadonlyMap<string, DictClass>;
  open: (loc: Location) => void;
}

const LinksContext = createContext<InspectorLinks | null>(null);
export const InspectorLinksProvider = LinksContext.Provider;
export const useInspectorClasses = () => useContext(LinksContext)?.classes;

const OwnerContext = createContext<string | undefined>(undefined);
export const ReflectionOwner = OwnerContext.Provider;
export const useReflectionOwner = () => useContext(OwnerContext);

export const CARD_DELAY_MS = 400;
const CARD_LINGER_MS = 150;

function resolve(links: InspectorLinks | null, to: Location) {
  const cls = links?.classes.get(to.cls);
  if (!cls) return null;
  if (to.member === undefined) return { cls, member: undefined };
  const member = sectionsOf(cls)
    .flatMap((s) => s.members)
    .find((m) => m.name === to.member);
  // A member that the class lacks gets no link, not a link to the class.
  return member ? { cls, member } : null;
}

/** Only one card shows at a time. A second link's card closes the first. */
let shown: { close: () => void } | null = null;

/**
 * Links in the value tree are not tab stops, because a large result would have one per link
 * (CC3-T168). The links in the list of enum candidates are.
 */
const TabStopContext = createContext(false);
export const LinkTabStops = TabStopContext.Provider;

/**
 * A link can sit inside a row's toggle button, so its click, Enter and Space must not reach that
 * button.
 */
export function InspectorLink({ to, children }: { to: Location; children: ReactNode }) {
  const links = useContext(LinksContext);
  const tabStop = useContext(TabStopContext);
  const target = resolve(links, to);
  const anchor = useRef<HTMLSpanElement>(null);
  const [card, setCard] = useState<{ at: DOMRect; type: CSSProperties } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const handle = useRef({ close: () => {} });
  const close = () => {
    clearTimeout(timer.current);
    if (shown === handle.current) shown = null;
    setCard(null);
  };
  handle.current.close = close;
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (shown === handle.current) shown = null;
    },
    [],
  );
  if (!links || !target) return <>{children}</>;

  const later = (fn: () => void, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(fn, ms);
  };
  const show = () =>
    later(() => {
      if (shown && shown !== handle.current) shown.close();
      shown = handle.current;
      const el = anchor.current;
      setCard(el ? { at: el.getBoundingClientRect(), type: consoleType(el) } : null);
    }, CARD_DELAY_MS);
  const hide = () => later(close, CARD_LINGER_MS);
  const stay = () => clearTimeout(timer.current);
  const open = () => {
    close();
    links.open({ cls: target.cls.name, member: target.member?.name });
  };

  return (
    <>
      <span
        ref={anchor}
        role="link"
        tabIndex={tabStop ? 0 : -1}
        data-inspector-link={
          target.member ? `${target.cls.name}.${target.member.name}` : target.cls.name
        }
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          open();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.stopPropagation();
            e.preventDefault();
            open();
          } else if (e.key === "Escape") close();
        }}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        className="cursor-pointer hover:underline hover:decoration-solid underline-offset-2"
      >
        {children}
      </span>
      {card &&
        createPortal(
          <HoverCard
            at={card.at}
            type={card.type}
            cls={target.cls}
            member={target.member}
            onEnter={stay}
            onLeave={hide}
            onOpen={open}
            onClose={close}
          />,
          document.body,
        )}
    </>
  );
}

const KIND_WORD = { class: "class", collection: "collection", enum: "enum" } as const;

/**
 * The card is portalled to <body>, outside the console's `.console-scale` root, so it has to bring
 * the console's font size, font and ligatures along.
 */
export function consoleType(el: Element): CSSProperties {
  const cs = getComputedStyle(el);
  const v = (name: string) => cs.getPropertyValue(name).trim() || undefined;
  return {
    "--console-font-size": v("--console-font-size"),
    "--font-mono": v("--font-mono"),
    "--console-letter-spacing": v("--console-letter-spacing"),
    fontVariantLigatures: cs.fontVariantLigatures || undefined,
  } as CSSProperties;
}

/** The gap between the link and the card. The arrow spans it. */
const CARD_GAP = 7;
const ARROW_HALF = 5;
const EDGE = 8;

export interface CardPlace {
  left: number;
  top: number;
  side: "above" | "below";
  arrowX: number;
}

/**
 * The card goes above the link when there is room: most links are low in the panel, with the newest
 * output, and a card above is never under the pointer. It stays inside the panel sideways, with the
 * arrow still at the link.
 */
export function placeCard(
  at: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
  w: number,
  h: number,
  vw: number,
  vh: number,
): CardPlace {
  const mid = (at.left + at.right) / 2;
  const left = Math.max(EDGE, Math.min(mid - w / 2, vw - w - EDGE));
  const above = at.top - CARD_GAP - h;
  const side = above >= EDGE || at.bottom + CARD_GAP + h > vh - EDGE ? "above" : "below";
  // With no room on either side, the card is pinned to the top and scrolls inside.
  const top = side === "above" ? Math.max(EDGE, above) : at.bottom + CARD_GAP;
  const arrowX = Math.max(ARROW_HALF + 4, Math.min(mid - left, w - ARROW_HALF - 4));
  return { left, top, side, arrowX };
}

function HoverCard({
  at,
  type,
  cls,
  member,
  onEnter,
  onLeave,
  onOpen,
  onClose,
}: {
  at: DOMRect;
  type: CSSProperties;
  cls: DictClass;
  member?: Member;
  onEnter: () => void;
  onLeave: () => void;
  onOpen: () => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CardPlace | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setPlace(placeCard(at, el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight));
  }, [at]);
  // The card stays where the link was when it opened, so a scroll or a resize has to close it.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    const onScroll = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) closeRef.current();
    };
    const onResize = () => closeRef.current();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const isValue = cls.kind === "enum" && (member === undefined || member.value !== undefined);
  return (
    <div
      ref={box}
      role="dialog"
      aria-label={member ? `${cls.name}.${member.name}` : cls.name}
      data-part="hover-card"
      // React events bubble through the portal to the link's row, which must not react to them.
      onClick={(e) => e.stopPropagation()}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onFocus={onEnter}
      onBlur={onLeave}
      data-side={place?.side}
      style={{
        ...type,
        ...(place
          ? { left: place.left, top: place.top }
          : { left: 0, top: 0, visibility: "hidden" }),
      }}
      className="console-scale fixed z-50 flex flex-col w-[min(26em,calc(100vw-16px))]
        max-h-[min(26em,calc(100vh-24px))] rounded-sm border border-accent-500 bg-widget-background-600
        shadow-card text-xs text-text-500 font-sans"
    >
      {place && (
        <div
          aria-hidden
          data-part="hover-card-arrow"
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
        <span className="font-mono font-bold text-text-500 wrap-anywhere min-w-0">
          {cls.name}
          {member && !isValue && `.${member.name}`}
        </span>
        <span className="ml-auto shrink-0 text-text-700">{KIND_WORD[cls.kind]}</span>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-gui-lg py-gui-sm">
        {member && !isValue ? <MemberSummary member={member} /> : <ClassSummary cls={cls} />}
        {isValue && <EnumValues cls={cls} current={member?.name} />}
      </div>
      <div className="flex border-t border-border-800 px-gui-lg py-gui-md">
        <button
          type="button"
          onClick={onOpen}
          // accent-600, because 500 is too light behind the on-accent text.
          className="ml-auto px-gui-xl py-gui-xs rounded-xs font-medium bg-accent-600 text-on-accent-500
            hover:bg-accent-hover-600"
        >
          Open in Inspector
        </button>
      </div>
    </div>
  );
}

function Help({ item }: { item: HelpText }) {
  if (!item.help && !item.supplements?.length) return null;
  return <HelpParts item={item} className="text-text-600 wrap-anywhere" text={(t) => t} />;
}

function count(n: number, one: string, many: string) {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

function ClassSummary({ cls }: { cls: DictClass }) {
  const counts =
    cls.kind === "enum"
      ? count(cls.staticProperties.length, "value", "values")
      : [
          count(cls.properties.length, "property", "properties"),
          count(cls.methods.length, "method", "methods"),
        ].join(" · ");
  return (
    <div className="flex flex-col gap-gui-xs">
      <Help item={cls} />
      <p className="text-text-700">
        {cls.kind === "collection" && cls.baseClass && <>of {cls.baseClass} · </>}
        {counts}
      </p>
    </div>
  );
}

function MemberSummary({ member }: { member: Member }) {
  const args = member.arguments?.map((a) => (a.optional ? `${a.name}?` : a.name)).join(", ");
  return (
    <div className="flex flex-col gap-gui-xs">
      <p className="font-mono wrap-anywhere">
        {member.access === "method" && <span className="text-text-600">({args}) → </span>}
        <span className="text-value-native">{typeText(member.type)}</span>
        {member.access === "readonly" && (
          <span className="text-text-700 font-sans"> · read-only</span>
        )}
      </p>
      <Help item={member} />
    </div>
  );
}

function EnumValues({ cls, current }: { cls: DictClass; current?: string }) {
  const here = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    const el = here.current;
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <ul className="mt-gui-sm flex flex-col">
      {cls.staticProperties.map((v) => (
        <li
          key={v.name}
          ref={v.name === current ? here : undefined}
          aria-current={v.name === current || undefined}
          className={cn(
            "flex items-center gap-gui-md px-gui-xs rounded-xs font-mono",
            v.name === current && "bg-selected-500",
          )}
        >
          <span className="min-w-0 flex-1 select-all wrap-anywhere text-value-enum">{v.name}</span>
          <CopyButton text={`${cls.name}.${v.name}`} />
        </li>
      ))}
    </ul>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState<boolean | null>(null);
  useEffect(() => {
    if (done === null) return;
    const t = setTimeout(() => setDone(null), 1200);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      title={done === false ? `Could not copy ${text}` : `Copy ${text}`}
      onClick={() => void copyText(text).then(setDone)}
      className="shrink-0 px-gui-sm rounded-xs font-sans text-2xs text-text-700 hover:text-text-500 hover:bg-widget-background-500"
    >
      {done === true ? "Copied" : done === false ? "Failed" : "Copy"}
    </button>
  );
}

/** Falls back to execCommand where the clipboard API is missing or fails. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  const area = document.createElement("textarea");
  try {
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
