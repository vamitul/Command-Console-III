import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { IDLE_MS, Presence } from "./presence";

/** The helper links up while its tools are in use, and unlinks IDLE_MS after. */

let wake: ReturnType<typeof vi.fn<() => void>>;
let sleep: ReturnType<typeof vi.fn<() => void>>;
let clock = 1000;
const make = (idleMs = 100) => new Presence({ idleMs, wake, sleep, now: () => clock });

beforeEach(() => {
  vi.useFakeTimers();
  wake = vi.fn<() => void>();
  sleep = vi.fn<() => void>();
  clock = 1000;
});
afterEach(() => vi.useRealTimers());

describe("Presence", () => {
  it("never wakes while no tool is used", () => {
    const p = make();
    vi.advanceTimersByTime(IDLE_MS * 2);
    expect(wake).not.toHaveBeenCalled();
    expect(sleep).not.toHaveBeenCalled();
    expect(p.isAwake).toBe(false);
    expect(p.wokeAt).toBe(0);
  });

  it("wakes once at the first tool, and records when", () => {
    const p = make();
    p.enter();
    clock = 2000;
    p.enter();
    expect(wake).toHaveBeenCalledOnce();
    expect(p.isAwake).toBe(true);
    expect(p.wokeAt).toBe(1000);
    expect(p.inUse).toBe(2);
  });

  it("sleeps idleMs after the last tool ends, not before", () => {
    const p = make();
    p.enter();
    p.enter();
    p.leave();
    vi.advanceTimersByTime(500);
    expect(sleep).not.toHaveBeenCalled(); // one is still in progress
    p.leave();
    vi.advanceTimersByTime(99);
    expect(sleep).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(sleep).toHaveBeenCalledOnce();
    expect(p.isAwake).toBe(false);
  });

  it("a tool starting during the idle wait keeps the link", () => {
    const p = make();
    p.enter();
    p.leave();
    vi.advanceTimersByTime(90);
    p.enter();
    vi.advanceTimersByTime(1000);
    expect(sleep).not.toHaveBeenCalled();
    expect(wake).toHaveBeenCalledOnce();
    p.leave();
    vi.advanceTimersByTime(100);
    expect(sleep).toHaveBeenCalledOnce();
  });

  it("wakes again at the next tool after sleeping", () => {
    const p = make();
    p.enter();
    p.leave();
    vi.advanceTimersByTime(100);
    clock = 5000;
    p.enter();
    expect(wake).toHaveBeenCalledTimes(2);
    expect(p.wokeAt).toBe(5000);
    expect(p.isAwake).toBe(true);
  });

  it("a tool starting inside the sleep call itself is awake after it", () => {
    const p = new Presence({ idleMs: 100, wake, sleep: () => p.enter(), now: () => clock });
    p.enter();
    p.leave();
    vi.advanceTimersByTime(100);
    expect(wake).toHaveBeenCalledTimes(2);
    expect(p.isAwake).toBe(true);
  });

  it("ignores a leave without its enter", () => {
    const p = make();
    p.leave();
    vi.advanceTimersByTime(1000);
    expect(p.inUse).toBe(0);
    expect(sleep).not.toHaveBeenCalled();
    p.enter();
    p.leave();
    p.leave();
    expect(p.inUse).toBe(0);
    vi.advanceTimersByTime(100);
    expect(sleep).toHaveBeenCalledOnce();
  });

  it("neither wakes nor sleeps after close", () => {
    const p = make();
    p.enter();
    p.leave();
    p.close();
    vi.advanceTimersByTime(1000);
    expect(sleep).not.toHaveBeenCalled();
    p.enter();
    expect(wake).toHaveBeenCalledOnce();
    p.close();
  });

  it("defaults to two minutes", () => {
    expect(IDLE_MS).toBe(120_000);
    const p = new Presence({ wake, sleep });
    p.enter();
    p.leave();
    vi.advanceTimersByTime(IDLE_MS - 1);
    expect(sleep).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(sleep).toHaveBeenCalledOnce();
  });
});
