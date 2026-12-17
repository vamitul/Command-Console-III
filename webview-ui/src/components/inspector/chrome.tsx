import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type SVGProps,
} from "react";
import { cn } from "@/lib/utils";
import type { InspectorSettings } from "../../../../types/messages";
import type { Model, Nav } from "./model";

export interface Ctx {
  model: Model;
  prefs: InspectorSettings;
  nav: Nav;
}

const InspectorContext = createContext<Ctx | null>(null);
export const InspectorProvider = InspectorContext.Provider;

export function useInspector(): Ctx {
  const ctx = useContext(InspectorContext);
  if (!ctx) throw new Error("useInspector outside an InspectorProvider");
  return ctx;
}

/**
 * The toolbar, strips and fields keep this size whatever the font-size preference, as the console's
 * chrome does.
 */
export function Frame({ children }: { children: ReactNode }) {
  return (
    <div
      className="console-scale h-full"
      style={{ "--console-font-size": "14px" } as CSSProperties}
    >
      <div className="h-full flex flex-col text-sm text-text-500 bg-panel-background-500 font-sans">
        {children}
      </div>
    </div>
  );
}

/**
 * Scales its text with the font-size preference, as the console does. text-sm is the chosen size.
 * Do not give it a `position`: the class page measures its sections' offsets against its scroller.
 */
export function Scaled({
  children,
  className,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { children?: ReactNode }) {
  const { prefs } = useInspector();
  const lines =
    prefs.density === "compact" ? { sm: 18, xs: 16, xxs: 14 } : { sm: 20, xs: 18, xxs: 15 };
  const style = {
    "--console-font-size": `${(prefs.fontSize * 14) / 12}px`,
    "--text-sm--line-height": `calc(${lines.sm} * var(--scale))`,
    "--text-xs--line-height": `calc(${lines.xs} * var(--scale))`,
    "--text-2xs--line-height": `calc(${lines.xxs} * var(--scale))`,
  } as CSSProperties;
  return (
    <div
      data-part="scaled"
      className={cn("console-scale text-sm", className)}
      style={style}
      {...rest}
    >
      {children}
    </div>
  );
}

export function rowPad(prefs: InspectorSettings) {
  return prefs.density === "compact" ? "py-[calc(3*var(--scale))]" : "py-[calc(6*var(--scale))]";
}

/**
 * Selects the field's text on focus, so typing replaces it. The mouseup of the click that gave the
 * focus would undo the selection, so that one is stopped.
 */
export function useSelectOnFocus() {
  const fresh = useRef(false);
  return {
    onFocus: (e: React.FocusEvent<HTMLInputElement>) => {
      fresh.current = true;
      const el = e.currentTarget;
      requestAnimationFrame(() => el.select());
    },
    onMouseUp: (e: React.MouseEvent<HTMLInputElement>) => {
      if (fresh.current) e.preventDefault();
      fresh.current = false;
    },
  };
}

function Svg({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export const IconBack = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M15 18l-6-6 6-6" />
  </Svg>
);
export const IconForward = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <path d="M9 18l6-6-6-6" />
  </Svg>
);
export const IconSearch = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </Svg>
);
export const IconChevron = ({ open, ...p }: SVGProps<SVGSVGElement> & { open?: boolean }) => (
  <Svg {...p} className={cn("transition-transform", open && "rotate-90", p.className)}>
    <path d="M9 6l6 6-6 6" />
  </Svg>
);
export const IconSidebar = (p: SVGProps<SVGSVGElement>) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
  </Svg>
);

export function ToolButton({
  title,
  onClick,
  disabled,
  pressed,
  children,
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "shrink-0 flex items-center justify-center w-[1.7em] h-[1.7em] rounded-xs text-sm transition-colors",
        "text-text-700 hover:text-text-500 hover:bg-widget-background-500",
        "disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-text-700",
        pressed && "text-accent-400 bg-selected-500",
      )}
    >
      {children}
    </button>
  );
}

export function NavButtons() {
  const { nav } = useInspector();
  return (
    <>
      <ToolButton title="Back (Alt+←)" onClick={nav.back} disabled={!nav.canBack}>
        <IconBack />
      </ToolButton>
      <ToolButton title="Forward (Alt+→)" onClick={nav.forward} disabled={!nav.canForward}>
        <IconForward />
      </ToolButton>
    </>
  );
}

/** Each of these keys has a button or a field that does the same. */
export function useInspectorKeys(root: React.RefObject<HTMLElement | null>, focusJump: () => void) {
  const { nav } = useInspector();
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key === "ArrowLeft") nav.back();
      else if (e.altKey && e.key === "ArrowRight") nav.forward();
      else if (e.key === "/" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        focusJump();
      } else return;
      e.preventDefault();
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, [root, nav, focusJump]);
}
