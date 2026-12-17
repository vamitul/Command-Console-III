/**
 * Keeps the helper linked to the panel only while its tools are in use. Clients start their MCP
 * servers whether or not the agent uses them, and the panel would count each one as an agent at
 * work. The first tool that needs the panel wakes the helper, and IDLE_MS after the last
 * one it sleeps again.
 */

/**
 * Longer than the gap between an agent's calls in one turn, but short enough that an agent waiting
 * for its user soon leaves the panel's count. Waking makes the next call wait for a panel scan.
 */
export const IDLE_MS = 2 * 60_000;

export interface PresenceOptions {
  idleMs?: number;
  wake: () => void;
  sleep: () => void;
  now?: () => number;
}

export class Presence {
  private active = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private awake = false;
  private since = 0;
  private closed = false;

  constructor(private readonly o: PresenceOptions) {}

  get isAwake(): boolean {
    return this.awake;
  }

  /** In epoch ms, or 0 before the first wake. */
  get wokeAt(): number {
    return this.since;
  }

  get inUse(): number {
    return this.active;
  }

  enter(): void {
    if (this.closed) return;
    this.active++;
    this.clearTimer();
    if (this.awake) return;
    this.awake = true;
    this.since = (this.o.now ?? Date.now)();
    this.o.wake();
  }

  leave(): void {
    if (this.active === 0) return;
    this.active--;
    if (this.active > 0 || this.closed || !this.awake) return;
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.active > 0 || !this.awake || this.closed) return;
      this.awake = false;
      this.o.sleep();
    }, this.o.idleMs ?? IDLE_MS);
    this.timer.unref?.();
  }

  close(): void {
    this.closed = true;
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
