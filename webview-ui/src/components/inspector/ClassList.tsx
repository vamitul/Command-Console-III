import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { DictClass } from "../../../../types/dictionary";
import { IconChevron, rowPad, Scaled, useInspector } from "./chrome";
import { FilterField } from "./fields";
import { flipped } from "./hooks";
import { score } from "./model";
import { KindGlyph } from "./types";

export function ClassList({ onPicked }: { onPicked?: () => void }) {
  const { model, nav, prefs } = useInspector();
  const [filter, setFilter] = useState("");
  const [bySuite, setBySuite] = useState(true);
  const q = filter.trim().toLowerCase();
  const suites = useMemo(
    () =>
      model.dict.toc.map((t) => ({
        title: t.title.replace(/ Suite$/, ""),
        classes: (t.topics ?? [])
          .map((x) => model.byName.get(x.ref ?? x.title))
          .filter((c): c is DictClass => !!c)
          .sort((a, b) => a.name.localeCompare(b.name)),
      })),
    [model],
  );
  // The current class's suite starts open; after that the user opens and closes them.
  const [openSuites, setOpenSuites] = useState<Set<string>>(
    () =>
      new Set(
        suites.filter((s) => s.classes.some((c) => c.name === nav.loc.cls)).map((s) => s.title),
      ),
  );
  const matching = (c: DictClass) => !q || score(c.name, q) > 0;
  const pick = (c: DictClass) => {
    nav.go({ cls: c.name });
    onPicked?.();
  };
  const flipSuite = (title: string) => setOpenSuites((o) => flipped(o, title));

  const item = (c: DictClass, indent: boolean) => (
    <div
      key={c.name}
      role="option"
      tabIndex={0}
      aria-selected={c.name === nav.loc.cls}
      onClick={() => pick(c)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick(c);
        }
      }}
      className={cn(
        "flex items-baseline gap-gui-sm pr-gui-md cursor-pointer font-mono",
        indent ? "pl-[1.8em]" : "pl-gui-md",
        rowPad(prefs),
        c.name === nav.loc.cls
          ? "bg-selected-500 text-text-500"
          : "text-text-600 hover:bg-accent-500/10",
      )}
    >
      <KindGlyph kind={c.kind} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
    </div>
  );

  return (
    <div className="flex flex-col flex-1 min-w-0 min-h-0">
      <div className="flex items-center gap-gui-xs p-gui-sm">
        <FilterField
          value={filter}
          onChange={setFilter}
          title="Filter classes"
          className="flex-1"
        />
      </div>
      <div className="flex px-gui-sm pb-gui-sm border-b border-border-800" role="radiogroup">
        {(
          [
            [true, "Suites"],
            [false, "A–Z"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={label}
            type="button"
            role="radio"
            aria-checked={bySuite === v}
            onClick={() => setBySuite(v)}
            className={cn(
              "flex-1 py-px text-xs border border-widget-border-500 first:rounded-l-xs last:rounded-r-xs last:border-l-0",
              bySuite === v ? "bg-selected-500 text-text-500" : "text-text-700 hover:text-text-500",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <Scaled className="flex-1 overflow-y-auto overflow-x-hidden py-gui-xs" role="listbox">
        {bySuite && !q
          ? suites.map((s) => {
              const open = openSuites.has(s.title);
              return (
                <div key={s.title}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => flipSuite(s.title)}
                    className={cn(
                      "flex w-full items-center gap-gui-xs px-gui-sm text-left cursor-pointer text-text-600 hover:text-text-500",
                      rowPad(prefs),
                    )}
                  >
                    <IconChevron open={open} className="text-xs text-text-700" />
                    <span>{s.title}</span>
                    <span className="ml-auto text-xs text-text-700">{s.classes.length}</span>
                  </button>
                  {open && s.classes.map((c) => item(c, true))}
                </div>
              );
            })
          : model.sorted.filter(matching).map((c) => item(c, false))}
      </Scaled>
    </div>
  );
}
