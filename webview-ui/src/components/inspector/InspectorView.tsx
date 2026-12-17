import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { cn } from "@/lib/utils";
import type { DictClass, Dictionary } from "../../../../types/dictionary";
import type { DictionaryStatusMessage, InspectorSettings } from "../../../../types/messages";
import {
  Frame,
  IconBack,
  IconChevron,
  IconForward,
  IconSidebar,
  InspectorProvider,
  NavButtons,
  Scaled,
  ToolButton,
  useInspector,
  useInspectorKeys,
} from "./chrome";
import { IconGear } from "../console/icons";
import { InspectorLinksProvider, LinkTabStops } from "../console/InspectorLink";
import { ClassList } from "./ClassList";
import { FilterField, JumpField } from "./fields";
import { flipped, useMemberFilter, useOpenMember } from "./hooks";
import { ClassHeader, MemberRow } from "./members";
import { modelOf, ordered, sectionsOf, type Nav, type SectionId } from "./model";
import { dictionaryFailure } from "./DictionaryOverlay";
import { KindGlyph } from "./types";

export const START_CLASS = "Application";

const RECENT_MAX = 21;

interface Props {
  dictionary: Dictionary | null;
  settings: InspectorSettings;
  status: DictionaryStatusMessage | null;
  readError: string | null;
  onRetry: () => void;
  onRegenerate: () => void;
  onPreferences: () => void;
  nav: Nav;
  toastAnchor?: (el: HTMLElement | null) => void;
}

/**
 * Memoised, because the panel renders on each InDesign selection change and a class page can have
 * hundreds of rows.
 */
export const InspectorView = memo(function InspectorView({ dictionary, ...rest }: Props) {
  // `nav` is a prop because the dictionary is null while a new one is fetched, and the history has
  // to survive that.
  if (dictionary === null) return <NoDictionary {...rest} />;
  return <Inspector dictionary={dictionary} {...rest} />;
});

/**
 * Empty while the dictionary is checked or generated, because the DictionaryOverlay shows the
 * progress. A failure still shows here after the overlay is closed.
 */
function NoDictionary(props: Omit<Props, "dictionary">) {
  const failure = dictionaryFailure(props);
  if (failure === null) return null;
  return (
    <div className="flex flex-col items-start gap-gui-lg p-gui-xl text-sm">
      <p className="text-error-500">The scripting dictionary could not be generated</p>
      <p className="text-xs text-text-600 break-words">{failure.text}</p>
      <button
        type="button"
        onClick={failure.run}
        className="text-xs px-gui-lg py-gui-xs rounded-xs bg-accent-600 text-on-accent-500 hover:bg-accent-hover-600"
      >
        {failure.action}
      </button>
    </div>
  );
}

function Inspector({
  dictionary,
  settings,
  nav,
  onPreferences,
  toastAnchor,
}: Props & { dictionary: Dictionary; nav: Nav }) {
  const model = modelOf(dictionary);
  const ctx = useMemo(() => ({ model, prefs: settings, nav }), [model, settings, nav]);
  // For the enum names, which use the console's link and hover card.
  const go = nav.go;
  const links = useMemo(() => ({ classes: model.byName, open: go }), [model, go]);
  return (
    <InspectorProvider value={ctx}>
      <InspectorLinksProvider value={links}>
        <LinkTabStops value>
          <InspectorPage onPreferences={onPreferences} toastAnchor={toastAnchor} />
        </LinkTabStops>
      </InspectorLinksProvider>
    </InspectorProvider>
  );
}

/** The class list is a drawer over the page at any width. */
function InspectorPage({
  onPreferences,
  toastAnchor,
}: {
  onPreferences: () => void;
  toastAnchor?: (el: HTMLElement | null) => void;
}) {
  const { model, nav } = useInspector();
  const jump = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useInspectorKeys(
    root,
    useCallback(() => jump.current?.focus(), []),
  );
  const [drawer, setDrawer] = useState(false);
  // After a pick, focus goes to the class page, or it would fall to the body. The page
  // is inert until the drawer has closed, so this has to wait for the commit.
  const [picked, setPicked] = useState(0);
  const onPicked = useCallback(() => {
    setDrawer(false);
    setPicked((n) => n + 1);
  }, []);
  useEffect(() => {
    if (picked > 0) root.current?.querySelector<HTMLElement>('[data-part="class-page"]')?.focus();
  }, [picked]);
  const cls = model.byName.get(nav.loc.cls);
  const recent = nav.recent.filter((n) => model.byName.has(n)).slice(0, RECENT_MAX);

  return (
    <Frame>
      <div ref={root} data-view="inspector" className="@container flex flex-col h-full min-h-0">
        <div className="relative z-3 shadow-md bg-widget-background-600 border-b border-border-800">
          <div className="flex items-center gap-gui-xs px-gui-md py-gui-sm">
            <ToolButton title="Class list" pressed={drawer} onClick={() => setDrawer((d) => !d)}>
              <IconSidebar />
            </ToolButton>
            <NavButtons />
            <JumpField
              inputRef={jump}
              current={nav.loc.cls}
              onPicked={onPicked}
              className="flex-1 ml-gui-xs"
            />
            <ToolButton title="Preferences" onClick={onPreferences}>
              <IconGear />
            </ToolButton>
          </div>
          {recent.length > 0 && <RecentStrip names={recent} />}
        </div>
        <div className="relative flex flex-1 min-h-0">
          {drawer && (
            <div
              className="absolute inset-y-0 left-0 z-10 w-[85%] max-w-[18em] flex flex-col shadow-xl bg-panel-background-500 border-r border-border-800"
              onKeyDown={(e) => {
                if (e.key === "Escape") setDrawer(false);
              }}
            >
              <ClassList onPicked={onPicked} />
              <DictionarySource />
            </div>
          )}
          {drawer && (
            // The page is inert under the drawer, so this takes the click that closes the drawer.
            <div
              data-part="drawer-backdrop"
              className="absolute inset-0 z-[9]"
              onPointerDown={() => setDrawer(false)}
            />
          )}
          <div inert={drawer} className="relative flex flex-1 min-w-0 min-h-0">
            {cls ? <ClassPage key={cls.name} cls={cls} /> : <UnknownClass name={nav.loc.cls} />}
          </div>
          {/*
           * Covers the page and the drawer, but only the toast itself takes the pointer. The font
           * size is fixed, because a toast is chrome and looks the same on either tab.
           */}
          <div
            ref={toastAnchor}
            data-part="toast-anchor"
            className="console-scale absolute inset-0 z-20 pointer-events-none"
            style={{ "--console-font-size": "14px" } as CSSProperties}
          />
        </div>
      </div>
    </Frame>
  );
}

/** The history can name a class that a regenerated dictionary no longer has. */
function UnknownClass({ name }: { name: string }) {
  return (
    <Scaled>
      <p className="p-gui-xl text-sm text-text-600">
        This dictionary has no class named <span className="font-mono text-text-500">{name}</span>.
      </p>
    </Scaled>
  );
}

function DictionarySource() {
  const { model } = useInspector();
  const { app, classes } = model.dict;
  return (
    <div className="flex items-center gap-gui-md px-gui-md py-gui-sm border-t border-border-800 text-xs text-text-700">
      <span className="min-w-0 flex-1">
        {app.name} {app.version} · {classes.length.toLocaleString("en-US")} classes
      </span>
    </div>
  );
}

function ClassPage({ cls }: { cls: DictClass }) {
  const { nav, prefs } = useInspector();
  const sections = useMemo(() => sectionsOf(cls).filter((s) => s.members.length), [cls]);
  const { open, toggle, target } = useOpenMember(nav.loc);
  const { filter, setFilter, match } = useMemberFilter();
  // A link to a member that the filter hides clears the filter, so the member shows.
  useEffect(() => {
    const target = sections.flatMap((s) => s.members).find((m) => m.name === nav.loc.member);
    if (target && !match(target)) setFilter("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on a new place, not on typing
  }, [nav.loc]);
  const [collapsed, setCollapsed] = useState<Set<SectionId>>(new Set());

  useEffect(() => {
    const owner = sections.find((s) => s.members.some((m) => m.name === nav.loc.member));
    if (owner) setCollapsed((c) => (c.has(owner.id) ? flipped(c, owner.id) : c));
  }, [sections, nav.loc.member]);

  // The sections' sticky headers sit just under the strip, so they need its height.
  const scroller = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [stripH, setStripH] = useState(0);
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    setStripH(el.offsetHeight);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setStripH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const headers = useRef(new Map<SectionId, HTMLElement>());
  const [inView, setInView] = useState<SectionId | null>(null);
  const spy = useCallback(() => {
    const sc = scroller.current;
    if (!sc) return;
    let current: SectionId | null = null;
    for (const s of sections) {
      const h = headers.current.get(s.id);
      if (h && h.offsetTop - stripH <= sc.scrollTop + 1) current = s.id;
    }
    setInView(current ?? sections[0]?.id ?? null);
  }, [stripH, sections]);
  useEffect(spy, [spy, collapsed, filter]);

  const goTo = (id: SectionId) => {
    setCollapsed((c) => (c.has(id) ? flipped(c, id) : c));
    requestAnimationFrame(() => {
      const h = headers.current.get(id);
      if (h && scroller.current) scroller.current.scrollTop = h.offsetTop - stripH;
    });
  };
  const flip = (id: SectionId) => setCollapsed((c) => flipped(c, id));

  return (
    <div
      ref={scroller}
      onScroll={spy}
      data-part="class-page"
      // Focusable by script: a pick puts focus here, and then the keys scroll the page.
      tabIndex={-1}
      className="relative flex-1 min-w-0 overflow-y-auto overflow-x-hidden outline-none"
    >
      <Scaled>
        <ClassHeader cls={cls} />
      </Scaled>
      {sections.length > 0 && (
        <div
          ref={strip}
          className="sticky top-0 z-2 flex flex-wrap items-center gap-x-gui-sm gap-y-gui-xs px-gui-md py-gui-sm
            border-b border-border-800 bg-panel-background-500"
        >
          {sections.map((s) => {
            const n = filter ? s.members.filter(match).length : s.members.length;
            return (
              <button
                key={s.id}
                type="button"
                aria-current={inView === s.id}
                onClick={() => goTo(s.id)}
                className={cn(
                  "px-gui-md py-px rounded-xs text-xs whitespace-nowrap transition-colors",
                  inView === s.id
                    ? "bg-selected-500 text-text-500"
                    : "text-text-700 hover:text-text-500 hover:bg-widget-background-500",
                )}
              >
                {s.label} <span className="text-text-700">{n}</span>
              </button>
            );
          })}
          <FilterField
            value={filter}
            onChange={setFilter}
            title={`Filter ${cls.name}'s members`}
            className="flex-1 min-w-[9em]"
          />
        </div>
      )}
      <Scaled>
        {sections.map((s) => {
          const members = ordered(s.members, prefs.memberOrder, s.id).filter(match);
          const shut = collapsed.has(s.id);
          return (
            <section
              key={s.id}
              data-section={s.id}
              ref={(el) => {
                // The section and not its header, because a stuck header reports where it sticks.
                if (el) headers.current.set(s.id, el);
                else headers.current.delete(s.id);
              }}
            >
              <button
                type="button"
                aria-expanded={!shut}
                onClick={() => flip(s.id)}
                style={{ top: stripH }}
                className="sticky z-1 flex w-full items-center gap-gui-xs px-gui-md py-gui-xs text-left cursor-pointer
                bg-widget-background-600 border-b border-border-800 text-xs font-medium text-text-600 hover:text-text-500"
              >
                <IconChevron open={!shut} className="text-text-700" />
                {s.label}
                <span className="text-text-700 font-normal">
                  {filter ? `${members.length} of ${s.members.length}` : s.members.length}
                </span>
              </button>
              {!shut &&
                members.map((m) => (
                  <MemberRow
                    key={m.name}
                    cls={cls}
                    member={m}
                    section={s.id}
                    open={open.has(m.name)}
                    onToggle={() => toggle(m.name)}
                    rowRef={m.name === nav.loc.member ? target : undefined}
                  />
                ))}
            </section>
          );
        })}
      </Scaled>
    </div>
  );
}

/**
 * The classes visited, the current one first, on one line that scrolls sideways with the
 * ‹ › buttons and the mouse wheel.
 */
function RecentStrip({ names }: { names: string[] }) {
  const { model, nav } = useInspector();
  const strip = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = strip.current;
    if (!el) return;
    const left = el.scrollLeft > 0;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    // Returns the same object when nothing changed, so a scroll tick renders nothing.
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  useLayoutEffect(() => {
    if (strip.current) strip.current.scrollLeft = 0;
  }, [names[0]]);
  useLayoutEffect(() => {
    measure();
    const el = strip.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the array is new on each render
  }, [measure, names.join("\n")]);
  const by = (dir: 1 | -1) =>
    strip.current?.scrollBy({ left: dir * strip.current.clientWidth * 0.7, behavior: "smooth" });
  return (
    <div className="flex items-center gap-gui-xs px-gui-sm pb-gui-sm">
      <ToolButton title="Scroll left" onClick={() => by(-1)} disabled={!edges.left}>
        <IconBack />
      </ToolButton>
      <div
        ref={strip}
        role="group"
        aria-label="Recent classes"
        onScroll={measure}
        onWheel={(e) => {
          if (strip.current && Math.abs(e.deltaY) > Math.abs(e.deltaX))
            strip.current.scrollLeft += e.deltaY;
        }}
        className="flex-1 min-w-0 flex items-center gap-gui-sm overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {names.map((name) => {
          const c = model.byName.get(name);
          if (!c) return null;
          const here = name === nav.loc.cls;
          return (
            <button
              key={name}
              type="button"
              title={c.help}
              aria-current={here || undefined}
              onClick={() => nav.go({ cls: name })}
              className={cn(
                "shrink-0 flex items-center gap-gui-xs px-gui-sm py-px rounded-xs text-2xs font-mono whitespace-nowrap",
                here
                  ? "bg-selected-500 text-text-500"
                  : "text-text-600 hover:text-text-500 hover:bg-widget-background-500",
              )}
            >
              <KindGlyph kind={c.kind} className="text-2xs" />
              {name}
            </button>
          );
        })}
      </div>
      <ToolButton title="Scroll right" onClick={() => by(1)} disabled={!edges.right}>
        <IconForward />
      </ToolButton>
    </div>
  );
}
