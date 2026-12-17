import { useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { OutputEntry } from "./OutputEntry";
import type { UiConsoleEntry } from "../../hooks/console-entries";

/**
 * Only the entries near the viewport are mounted; row heights are re-measured on each
 * render.
 */
export function ConsoleOutput({
  entries,
  showEngineTags,
  onStopWaiting,
}: {
  entries: UiConsoleEntry[];
  showEngineTags: boolean;
  onStopWaiting?: (requestId: string) => void;
}) {
  const parentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 48,
    getItemKey: (index) => entries[index].requestId,
    overscan: 10,
  });

  const last = entries[entries.length - 1];
  const lastKey = last
    ? `${last.requestId}:${last.result ? 1 : 0}:${last.liveLogs?.length ?? 0}`
    : "";
  useEffect(() => {
    if (entries.length > 0) {
      virtualizer.scrollToIndex(entries.length - 1, { align: "end" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lastKey encodes the triggers
  }, [entries.length, lastKey]);

  return (
    <div
      ref={parentRef}
      className="console-scale flex-1 overflow-y-auto font-mono"
      style={{ fontSize: "var(--console-font-size)" }}
    >
      {/*
       * data-count: the entry total, which the mounted window cannot show; test/support/panel.ts
       * uses it.
       */}
      <div
        data-count={entries.length}
        style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}
      >
        {virtualizer.getVirtualItems().map((item) => (
          <div
            key={item.key}
            data-index={item.index}
            ref={virtualizer.measureElement}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${item.start}px)`,
            }}
          >
            <OutputEntry
              entry={entries[item.index]}
              showEngineTag={showEngineTags}
              onStopWaiting={onStopWaiting}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
