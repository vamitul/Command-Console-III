import { describe, expect, it } from "vite-plus/test";
import { HISTORY_PAGE_DEFAULT, PAGE_MAX } from "../../../types/agent-link";
import type { ConsoleEntry, ExecuteResult } from "../../../types/messages";
import { HISTORY_LOGS_MAX, HISTORY_TEXT_MAX, historyAnswer } from "./history";

let n = 0;
function entry(over: Partial<ConsoleEntry> & { kind?: string; ok?: boolean | null } = {}) {
  const requestId = over.requestId ?? `r${++n}`;
  const { ok = true, ...rest } = over;
  const result: ExecuteResult | undefined =
    ok === null
      ? undefined
      : {
          requestId,
          engine: over.engine ?? "extendscript",
          ok,
          ...(ok
            ? { result: { dataType: "NUMBER", response: 1 } }
            : { error: { dataType: "ERROR", response: { name: "Error", message: "boom" } } }),
          logs: [],
          durationMs: 3,
        };
  return {
    requestId,
    engine: "extendscript" as const,
    input: `code ${requestId}`,
    timestamp: Date.UTC(2026, 9, 18, 12, 0, 0),
    ...(result ? { result } : {}),
    ...rest,
  };
}

describe("historyAnswer", () => {
  it("gives the newest first, with who ran it, the code and the result", () => {
    const list = [
      entry({ requestId: "a" }),
      entry({ requestId: "b", engine: "uxp", origin: { kind: "agent", client: "claude-code" } }),
      entry({ requestId: "c", ok: false }),
    ];
    const got = historyAnswer(list, {});
    expect(got.total).toBe(3);
    expect(got.entries.map((e) => e.code)).toEqual(["code c", "code b", "code a"]);
    expect(got.entries[0]).toMatchObject({
      by: "user",
      engine: "extendscript",
      status: "error",
      error: { dataType: "ERROR", response: { message: "boom" } },
      at: "2026-10-18T12:00:00.000Z",
      durationMs: 3,
    });
    expect(got.entries[1]).toMatchObject({ by: "agent: claude-code", engine: "uxp", status: "ok" });
    expect(got.entries[1]!.value).toEqual({ dataType: "NUMBER", response: 1 });
  });

  it("filters by engine, by who ran it, and to failed runs", () => {
    const list = [
      entry({ requestId: "a" }),
      entry({ requestId: "b", engine: "uxp", origin: { kind: "agent", client: "x" } }),
      entry({ requestId: "c", ok: false }),
      entry({ requestId: "d", ok: null }),
    ];
    const codes = (args: object) => historyAnswer(list, args).entries.map((e) => e.code);
    expect(codes({ engine: "uxp" })).toEqual(["code b"]);
    expect(codes({ by: "agent" })).toEqual(["code b"]);
    expect(codes({ by: "user" })).toEqual(["code d", "code c", "code a"]);
    // A run still going has not failed.
    expect(codes({ failed: true })).toEqual(["code c"]);
    expect(codes({ failed: false })).toHaveLength(4);
    expect(historyAnswer(list, { engine: "uxp", by: "user" })).toEqual({
      total: 0,
      offset: 0,
      entries: [],
    });
  });

  it("shows a run still going as running, with no result", () => {
    const got = historyAnswer([entry({ ok: null })], {}).entries[0]!;
    expect(got.status).toBe("running");
    expect(got).not.toHaveProperty("value");
    expect(got).not.toHaveProperty("durationMs");
  });

  it("pages from the newest: offset and limit, the default and the cap", () => {
    const list = Array.from({ length: PAGE_MAX + 30 }, (_, i) => entry({ requestId: `p${i}` }));
    expect(historyAnswer(list, {}).entries).toHaveLength(HISTORY_PAGE_DEFAULT);
    const page = historyAnswer(list, { offset: 2, limit: 3 });
    expect(page.offset).toBe(2);
    expect(page.total).toBe(PAGE_MAX + 30);
    expect(page.entries.map((e) => e.code)).toEqual([
      `code p${PAGE_MAX + 27}`,
      `code p${PAGE_MAX + 26}`,
      `code p${PAGE_MAX + 25}`,
    ]);
    expect(historyAnswer(list, { limit: 10_000 }).entries).toHaveLength(PAGE_MAX);
    expect(historyAnswer(list, { offset: PAGE_MAX + 30 }).entries).toEqual([]);
  });

  it("leaves out the console's own messages: :help and the trim notice", () => {
    const list = [
      entry({ requestId: "sys-help" }),
      { ...entry({ requestId: "sys-notice" }), kind: "notice" },
      entry({ requestId: "real" }),
    ];
    const got = historyAnswer(list, {});
    expect(got.total).toBe(1);
    expect(got.entries[0]!.code).toBe("code real");
  });

  it("cuts long code and long values, saying how long they were", () => {
    const long = "x".repeat(HISTORY_TEXT_MAX + 10);
    const e = entry({ input: long });
    e.result!.result = { dataType: "STRING", response: long };
    const got = historyAnswer([e], {}).entries[0]!;
    expect(got.code).toHaveLength(
      HISTORY_TEXT_MAX + `… [cut: ${long.length} characters in all]`.length,
    );
    expect(got.code.endsWith(`[cut: ${long.length} characters in all]`)).toBe(true);
    expect(got.value).toEqual({ text: expect.stringContaining("characters in all]") as string });
  });

  it("gives the first logs and counts the rest", () => {
    const e = entry();
    e.result!.logs = Array.from({ length: HISTORY_LOGS_MAX + 5 }, (_, i) => ({
      level: "log" as const,
      parts: [{ dataType: "NUMBER" as const, response: i }],
    }));
    const got = historyAnswer([e], {}).entries[0]!;
    expect(got.logs).toHaveLength(HISTORY_LOGS_MAX);
    expect(got.moreLogs).toBe(5);
    expect(historyAnswer([entry()], {}).entries[0]).not.toHaveProperty("logs");
  });

  it("survives a bad timestamp and a value that will not serialize (negative)", () => {
    const e = entry({ timestamp: Number.NaN });
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    e.result!.result = cyclic as never;
    const got = historyAnswer([e], {}).entries[0]!;
    expect(got.at).toBe("");
    expect(got.value).toEqual({ text: "[not serializable]" });
    // Finite, but past what a Date holds: toISOString would throw (review r-mvdlj3t6).
    expect(historyAnswer([entry({ timestamp: 1e20 })], {}).entries[0]!.at).toBe("");
  });
});
