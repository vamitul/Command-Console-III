import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { STALE_AFTER_MS } from "../../types/agent-link";
import type { AgentHelper } from "../../types/messages";
import { AgentScanner, readHelpers, SCAN_MS, type ScannerFs } from "./scanner";

const NOW = 1_760_000_000_000;
const TOKEN = "ab".repeat(32);
const announce = (helperId: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    protocol: 1,
    helperId,
    port: 50000,
    token: TOKEN,
    pid: 9,
    client: "claude-code",
    started: NOW - 1000,
    heartbeat: NOW - 1000,
    ...over,
  });

function fakeFs(files: Record<string, string | (() => never)>, list?: () => unknown): ScannerFs {
  return {
    readdirSync: list ?? (() => Object.keys(files)),
    readFileSync: (path) => {
      const name = path.split(/[\\/]/).pop()!;
      const f = files[name];
      if (f === undefined) throw 2; // UXP throws a bare number
      return typeof f === "function" ? f() : f;
    },
  };
}

const helper = (helperId: string): AgentHelper => ({
  helperId,
  port: 50000,
  token: TOKEN,
  client: "claude-code",
});

describe("readHelpers", () => {
  it("lists live helpers sorted by id, leaving out everything else", () => {
    const fsys = fakeFs({
      "b.json": announce("b"),
      "a.json": announce("a"),
      "stale.json": announce("stale", { heartbeat: NOW - STALE_AFTER_MS - 1 }),
      "future.json": announce("future", { protocol: 2 }),
      "garbage.json": "{",
      "wrong.json": JSON.stringify({ helperId: "wrong" }),
      "a.tmp": announce("tmp"),
      "unreadable.json": () => {
        throw new Error("locked");
      },
    });
    expect(readHelpers("C:\\data\\agents", NOW, fsys)).toEqual([helper("a"), helper("b")]);
  });

  it("keeps a heartbeat exactly at the limit", () => {
    const fsys = fakeFs({ "a.json": announce("a", { heartbeat: NOW - STALE_AFTER_MS }) });
    expect(readHelpers("C:\\d", NOW, fsys)).toHaveLength(1);
  });

  it("is empty when the folder is missing or the listing is not a list", () => {
    const missing = fakeFs({}, () => {
      throw 2;
    });
    expect(readHelpers("C:\\d", NOW, missing)).toEqual([]);
    expect(
      readHelpers(
        "C:\\d",
        NOW,
        fakeFs({}, () => "a.json"),
      ),
    ).toEqual([]);
  });

  it("skips non-string names and a file read as binary", () => {
    const fsys: ScannerFs = {
      readdirSync: () => [7, "a.json"],
      readFileSync: () => new ArrayBuffer(4),
    };
    expect(readHelpers("C:\\d", NOW, fsys)).toEqual([]);
  });
});

describe("AgentScanner", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function make(allowed: { on: boolean }, files: Record<string, string>) {
    const send = vi.fn();
    const s = new AgentScanner({
      folder: () => "C:\\data",
      allowed: () => allowed.on,
      send,
      fs: fakeFs(files),
      now: () => NOW,
    });
    return { s, send };
  }

  it("sends the helpers while on, and only on a change", () => {
    vi.useFakeTimers();
    const files: Record<string, string> = { "a.json": announce("a") };
    const { s, send } = make({ on: true }, files);
    s.refresh();
    expect(send).toHaveBeenLastCalledWith([helper("a")]);
    expect(s.running).toBe(true);
    vi.advanceTimersByTime(SCAN_MS * 3);
    expect(send).toHaveBeenCalledTimes(1);
    files["b.json"] = announce("b");
    vi.advanceTimersByTime(SCAN_MS);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith([helper("a"), helper("b")]);
    s.stop();
  });

  it("force sends even unchanged (a reloaded page)", () => {
    const { s, send } = make({ on: true }, { "a.json": announce("a") });
    s.refresh();
    s.refresh(true);
    expect(send).toHaveBeenCalledTimes(2);
    s.stop();
  });

  it("off: sends [] once, reads nothing, stops the timer", () => {
    vi.useFakeTimers();
    const allowed = { on: true };
    const { s, send } = make(allowed, { "a.json": announce("a") });
    s.refresh();
    allowed.on = false;
    s.refresh();
    expect(send).toHaveBeenLastCalledWith([]);
    expect(s.running).toBe(false);
    vi.advanceTimersByTime(SCAN_MS * 5);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("never starts while off", () => {
    const { s, send } = make({ on: false }, { "a.json": announce("a") });
    s.refresh();
    expect(send).toHaveBeenCalledWith([]);
    expect(s.running).toBe(false);
  });

  it("sends [] when there is no data folder", () => {
    const send = vi.fn();
    const s = new AgentScanner({ folder: () => null, allowed: () => true, send });
    s.refresh();
    expect(send).toHaveBeenCalledWith([]);
    s.stop();
  });
});
