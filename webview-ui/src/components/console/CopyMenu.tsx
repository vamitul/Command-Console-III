import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import type { Envelope, ToastId } from "../../../../types/messages";
import {
  byteSize,
  copyAsJson,
  copyAsText,
  escapedPath,
  extendScriptPath,
  formatSize,
  isIncomplete,
  logAsJson,
  logAsText,
  nativePathOf,
} from "../../utils/copy-text";
import { resolveEnum, type Classes, type EnumScope } from "../../utils/enum-resolve";
import { copyText, useInspectorClasses } from "./InspectorLink";

/**
 * A copy is built from the envelope, never from the text on screen. The Menu key and
 * Shift+F10 open the menu on a focused row. Outside the output,
 * `utils/context-menu.ts` stops the webview's own menu, except in text inputs.
 */

/**
 * `scope` is where the value sits and `source` is the command as typed. An enum value needs both to
 * copy as the name the panel resolves.
 */
export type CopyTarget =
  | { kind: "value"; env: Envelope; thrown?: boolean; scope?: EnumScope; source?: string }
  | { kind: "log"; parts: Envelope[]; source?: string };

/** The confirmation of a copy larger than this names its size. */
export const NAME_SIZE_ABOVE = 1024 * 1024;

interface Opened {
  x: number;
  y: number;
  target?: CopyTarget;
  line?: Envelope[];
  selection?: string;
  from?: HTMLElement;
}

interface MenuApi {
  open: (o: Opened) => void;
  root: () => HTMLElement | null;
}

const MenuContext = createContext<MenuApi | null>(null);
const LogLineContext = createContext<Envelope[] | undefined>(undefined);

export function LogLine({ parts, children }: { parts: Envelope[]; children: ReactNode }) {
  return <LogLineContext.Provider value={parts}>{children}</LogLineContext.Provider>;
}

function selectionIn(root: HTMLElement | null): string | undefined {
  const sel = window.getSelection();
  if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return undefined;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return undefined;
  const text = sel.toString();
  return text === "" ? undefined : text;
}

const isMenuKey = (e: KeyboardEvent) => e.key === "ContextMenu" || (e.shiftKey && e.key === "F10");

/** Does nothing outside a CopyMenuProvider (the Inspector's hover card, tests). */
export function useCopyRow(target: CopyTarget) {
  const api = useContext(MenuContext);
  const line = useContext(LogLineContext);
  return useMemo(() => {
    if (!api) return {};
    const at = (el: HTMLElement, x: number, y: number) => {
      // A contextmenu event from the keyboard can come at 0,0. The menu then opens under the row.
      if (x === 0 && y === 0) {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.bottom };
      }
      return { x, y };
    };
    const open = (el: HTMLElement, x: number, y: number) =>
      api.open({
        ...at(el, x, y),
        target,
        line: target.kind === "value" ? line : undefined,
        selection: selectionIn(api.root()),
        from: el,
      });
    return {
      "data-copy": target.kind,
      onContextMenu: (e: MouseEvent<HTMLElement>) => {
        e.preventDefault();
        e.stopPropagation();
        open(e.currentTarget, e.clientX, e.clientY);
      },
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        if (!isMenuKey(e)) return;
        e.preventDefault();
        e.stopPropagation();
        open(e.currentTarget, 0, 0);
      },
    };
  }, [api, line, target]);
}

interface Item {
  label: string;
  run: () => { text: string; incomplete?: boolean };
}

/**
 * When the panel can only guess the enum, the copy has the engine's text with every candidate, so
 * it never passes a guess off as fact.
 */
function enumNamer(classes: Classes | undefined, source = "") {
  return (text: string, scope: EnumScope) => {
    if (!classes) return text;
    const r = resolveEnum(text, scope.hint, classes, source);
    return r.how === "prior" ? text : r.pick;
  };
}

function itemsFor(o: Opened, maxDepth: number, classes: Classes | undefined): Item[][] {
  const opts = { maxDepth, enumName: enumNamer(classes, o.target?.source) };
  const groups: Item[][] = [];
  if (o.selection !== undefined) {
    const text = o.selection;
    groups.push([{ label: "Copy selection", run: () => ({ text }) }]);
  }
  const t = o.target;
  if (t?.kind === "value") {
    const vo = { ...opts, thrown: t.thrown, scope: t.scope };
    const incomplete = () => isIncomplete(t.env);
    groups.push([
      {
        label: "Copy as text",
        run: () => ({ text: copyAsText(t.env, vo), incomplete: incomplete() }),
      },
      {
        label: "Copy as JSON",
        run: () => ({ text: copyAsJson(t.env, vo), incomplete: incomplete() }),
      },
    ]);
    const path = nativePathOf(t.env);
    if (path !== undefined) {
      groups.push([
        { label: "Copy as native path", run: () => ({ text: path }) },
        { label: "Copy as escaped path", run: () => ({ text: escapedPath(path) }) },
        { label: "Copy as ExtendScript path", run: () => ({ text: extendScriptPath(path) }) },
      ]);
    }
  }
  const line = t?.kind === "log" ? t.parts : o.line;
  if (line !== undefined) {
    const incomplete = () => line.some((p) => isIncomplete(p));
    const whole = t?.kind === "log";
    groups.push([
      {
        label: whole ? "Copy as text" : "Copy log line as text",
        run: () => ({ text: logAsText(line, opts), incomplete: incomplete() }),
      },
      {
        label: whole ? "Copy as JSON" : "Copy log line as JSON",
        run: () => ({ text: logAsJson(line, opts), incomplete: incomplete() }),
      },
    ]);
  }
  return groups;
}

/**
 * `onToast` reports that a copy worked, was cut short by Max depth or failed. `maxDepth` is the
 * current setting, which the warning names.
 */
export function CopyMenuProvider({
  maxDepth,
  onToast,
  children,
}: {
  maxDepth: number;
  onToast: (id: ToastId, note?: string) => void;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const classes = useInspectorClasses();
  const rootRef = useRef<HTMLDivElement>(null);
  const api = useMemo<MenuApi>(() => ({ open: setOpened, root: () => rootRef.current }), []);

  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const selection = selectionIn(rootRef.current);
    setOpened(selection === undefined ? null : { x: e.clientX, y: e.clientY, selection });
  };

  const close = useCallback(() => setOpened(null), []);
  const run = useCallback(
    (item: Item) => {
      opened?.from?.focus();
      setOpened(null);
      let copied: { text: string; incomplete?: boolean };
      try {
        copied = item.run();
      } catch {
        onToast("copy-failed");
        return;
      }
      const { text, incomplete } = copied;
      void copyText(text).then((ok) => {
        if (!ok) return onToast("copy-failed");
        if (incomplete) return onToast("copied-incomplete", String(maxDepth));
        const size = byteSize(text);
        onToast("copied", size > NAME_SIZE_ABOVE ? formatSize(size) : undefined);
      });
    },
    [maxDepth, onToast, opened],
  );

  return (
    <MenuContext.Provider value={api}>
      <div ref={rootRef} className="contents" data-copy-root onContextMenu={onContextMenu}>
        {children}
      </div>
      {opened && (
        <Menu
          at={opened}
          groups={itemsFor(opened, maxDepth, classes)}
          onRun={run}
          onClose={close}
        />
      )}
    </MenuContext.Provider>
  );
}

function Menu({
  at,
  groups,
  onRun,
  onClose,
}: {
  at: Opened;
  groups: Item[][];
  onRun: (item: Item) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  const from = at.from;
  // For Escape and Tab. A click elsewhere moves the focus itself.
  const dismiss = useCallback(() => {
    onClose();
    from?.focus();
  }, [onClose, from]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) onClose();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      dismiss();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose, dismiss]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const left = at.x + width > window.innerWidth ? Math.max(0, at.x - width) : at.x;
    const top = at.y + height > window.innerHeight ? Math.max(0, at.y - height) : at.y;
    setPos({ left, top });
  }, [at.x, at.y]);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const away = () => onClose();
    window.addEventListener("blur", away);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("blur", away);
      window.removeEventListener("resize", away);
    };
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const to = (n: number) => items[(n + items.length) % items.length]?.focus();
    if (e.key === "ArrowDown") to(i + 1);
    else if (e.key === "ArrowUp") to(i - 1);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(items.length - 1);
    else if (e.key === "Tab") dismiss();
    else return;
    e.preventDefault();
  };

  if (groups.length === 0) return null;
  return (
    <div
      ref={ref}
      role="menu"
      data-copy-menu
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-30 min-w-44 py-gui-xs font-sans text-sm text-text-500
        bg-widget-background-600 border border-widget-border-500 rounded-sm shadow-lg select-none"
    >
      {groups.map((group, g) => (
        <div
          key={g}
          role="group"
          className={cn(g > 0 && "border-t border-border-800 mt-gui-xs pt-gui-xs")}
        >
          {group.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => onRun(item)}
              className="block w-full text-left px-gui-lg py-gui-xs outline-none
                hover:bg-widget-background-500 focus:bg-widget-background-500"
            >
              {item.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
