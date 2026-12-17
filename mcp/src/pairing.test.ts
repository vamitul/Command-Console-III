import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { isHelperAnnouncement, LINK_PROTOCOL } from "../../types/agent-link";
import {
  Announcer,
  pidAlive,
  RETRY_LIMIT,
  RETRY_MS,
  sweep,
  SWEEP_AFTER_MS,
  TMP_SWEEP_AFTER_MS,
} from "./pairing";

const temps: string[] = [];
const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cc3-mcp-pairing-"));
  temps.push(d);
  return d;
};
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const id = { helperId: "h-1", port: 50123, token: "cd".repeat(32), pid: process.pid };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8")) as Record<string, unknown>;

describe("Announcer", () => {
  it("writes a valid announcement into <folder>/agents, and no .tmp", () => {
    const folder = temp();
    const a = new Announcer(id);
    a.announceInto(folder);
    const dir = path.join(folder, "agents");
    expect(fs.readdirSync(dir)).toEqual(["h-1.json"]);
    const file = read(path.join(dir, "h-1.json"));
    expect(isHelperAnnouncement(file)).toBe(true);
    expect(file).toMatchObject({ ...id, protocol: LINK_PROTOCOL, client: "agent" });
  });

  it("writes into each folder once", () => {
    const [f1, f2] = [temp(), temp()];
    const a = new Announcer(id);
    a.announceInto(f1);
    a.announceInto(f2);
    a.announceInto(f1);
    expect(a.folders).toHaveLength(2);
    expect(fs.existsSync(path.join(f2, "agents", "h-1.json"))).toBe(true);
  });

  it("asks for a 0700 folder and a 0600 file", () => {
    const mkdir = vi.spyOn(fs, "mkdirSync");
    const write = vi.spyOn(fs, "writeFileSync");
    new Announcer(id).announceInto(temp());
    expect(mkdir).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ mode: 0o700 }),
    );
    expect(write).toHaveBeenCalledWith(expect.any(String), expect.any(String), { mode: 0o600 });
  });

  it("refreshes the heartbeat on each beat, keeping started", () => {
    let t = 1000;
    const folder = temp();
    const a = new Announcer(id, () => t);
    a.announceInto(folder);
    t = 16000;
    a.beat();
    expect(read(path.join(folder, "agents", "h-1.json"))).toMatchObject({
      started: 1000,
      heartbeat: 16000,
    });
  });

  it("rewrites the client's name, cleaned", () => {
    const folder = temp();
    const a = new Announcer(id);
    a.announceInto(folder);
    a.setClient("claude\u0000-code");
    expect(read(path.join(folder, "agents", "h-1.json")).client).toBe("claude-code");
    a.setClient(42);
    expect(read(path.join(folder, "agents", "h-1.json")).client).toBe("agent");
  });

  it("removes its files on close, and writes nothing after", () => {
    const folder = temp();
    const a = new Announcer(id);
    a.announceInto(folder);
    a.close();
    a.beat();
    a.setClient("late");
    a.announceInto(temp());
    expect(fs.readdirSync(path.join(folder, "agents"))).toEqual([]);
    a.close();
  });

  it("withdraws its files, writes nothing while withdrawn, and resumes with a fresh heartbeat", () => {
    let now = 1000;
    const one = temp();
    const two = temp();
    const a = new Announcer(id, () => now);
    a.announceInto(one);
    a.withdraw();
    expect(a.announcing).toBe(false);
    expect(fs.readdirSync(path.join(one, "agents"))).toEqual([]);
    a.beat();
    a.setClient("named-while-idle");
    a.announceInto(two); // the folder is made and remembered, no file written
    expect(fs.readdirSync(path.join(one, "agents"))).toEqual([]);
    expect(fs.readdirSync(path.join(two, "agents"))).toEqual([]);
    now = 5000;
    a.resume();
    expect(a.announcing).toBe(true);
    for (const f of [one, two]) {
      const got = read(path.join(f, "agents", "h-1.json"));
      expect(got).toMatchObject({ client: "named-while-idle", heartbeat: 5000, started: 1000 });
    }
    a.withdraw();
    a.withdraw();
    expect(fs.readdirSync(path.join(two, "agents"))).toEqual([]);
  });

  it("does not resume after close", () => {
    const folder = temp();
    const a = new Announcer(id);
    a.announceInto(folder);
    a.withdraw();
    a.close();
    a.resume();
    expect(a.announcing).toBe(false);
    expect(fs.readdirSync(path.join(folder, "agents"))).toEqual([]);
  });

  it("survives a rename refused with EPERM, and a beat before the retry writes it", () => {
    const folder = temp();
    const a = new Announcer(id);
    const rename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("in use"), { code: "EPERM" });
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    a.announceInto(folder);
    expect(fs.existsSync(path.join(folder, "agents", "h-1.json"))).toBe(false);
    expect(err).not.toHaveBeenCalled();
    a.beat();
    expect(rename).toHaveBeenCalledTimes(2);
    expect(fs.existsSync(path.join(folder, "agents", "h-1.json"))).toBe(true);
  });

  describe("a rename refused while a reader has the file open", () => {
    const refuse = () => {
      throw Object.assign(new Error("in use"), { code: "EPERM" });
    };
    afterEach(() => {
      vi.useRealTimers();
    });

    it("retries after RETRY_MS, writing the client's name set meanwhile", () => {
      vi.useFakeTimers();
      const folder = temp();
      const a = new Announcer(id);
      a.announceInto(folder);
      vi.spyOn(fs, "renameSync").mockImplementationOnce(refuse);
      a.setClient("claude-code");
      const file = path.join(folder, "agents", "h-1.json");
      expect(read(file).client).toBe("agent");
      vi.advanceTimersByTime(RETRY_MS);
      expect(read(file).client).toBe("claude-code");
    });

    it("gives up after RETRY_LIMIT tries, until the next beat", () => {
      vi.useFakeTimers();
      const folder = temp();
      const a = new Announcer(id);
      const rename = vi.spyOn(fs, "renameSync").mockImplementation(refuse);
      a.announceInto(folder);
      vi.advanceTimersByTime(RETRY_MS * (RETRY_LIMIT + 5));
      expect(rename).toHaveBeenCalledTimes(RETRY_LIMIT);
      rename.mockRestore();
      a.beat();
      expect(fs.existsSync(path.join(folder, "agents", "h-1.json"))).toBe(true);
    });

    it("stops retrying once closed", () => {
      vi.useFakeTimers();
      const folder = temp();
      const a = new Announcer(id);
      const rename = vi.spyOn(fs, "renameSync").mockImplementation(refuse);
      a.announceInto(folder);
      a.close();
      vi.advanceTimersByTime(RETRY_MS * 5);
      expect(rename).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("never retries any other error", () => {
      vi.useFakeTimers();
      const rename = vi.spyOn(fs, "renameSync").mockImplementation(() => {
        throw Object.assign(new Error("gone"), { code: "ENOENT" });
      });
      vi.spyOn(console, "error").mockImplementation(() => {});
      new Announcer(id).announceInto(temp());
      vi.advanceTimersByTime(RETRY_MS * 5);
      expect(rename).toHaveBeenCalledOnce();
    });
  });

  it("logs, not throws, any other write error", () => {
    const folder = temp();
    vi.spyOn(fs, "writeFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => new Announcer(id).announceInto(folder)).not.toThrow();
    expect(err).toHaveBeenCalledOnce();
  });
});

describe("sweep", () => {
  const NOW = 10 * SWEEP_AFTER_MS;
  const put = (dir: string, name: string, over: Record<string, unknown>) =>
    fs.writeFileSync(
      path.join(dir, name),
      JSON.stringify({
        protocol: 1,
        helperId: name.replace(/\.json$/, ""),
        port: 1,
        token: "ef".repeat(32),
        pid: 1,
        client: "x",
        started: NOW,
        heartbeat: NOW,
        ...over,
      }),
    );

  it("removes a dead pid's file and one over a day old; keeps the rest", () => {
    const dir = temp();
    put(dir, "dead.json", { pid: 111 });
    put(dir, "old.json", { pid: 222, heartbeat: NOW - SWEEP_AFTER_MS - 1 });
    put(dir, "stalled.json", { pid: 222, heartbeat: NOW - 60_000 });
    put(dir, "self.json", { pid: 111 });
    fs.writeFileSync(path.join(dir, "garbage.json"), "{");
    put(dir, "other.tmp", { pid: 111 });
    const removed = sweep(dir, "self", NOW, (pid) => pid !== 111);
    expect(removed.sort()).toEqual(["dead.json", "old.json"]);
    expect(fs.readdirSync(dir).sort()).toEqual([
      "garbage.json",
      "other.tmp",
      "self.json",
      "stalled.json",
    ]);
  });

  it("removes another helper's .tmp once it is a minute old, never a fresh one or its own", () => {
    const dir = temp();
    const now = Date.now();
    for (const name of ["old.tmp", "fresh.tmp", "self.tmp"])
      fs.writeFileSync(path.join(dir, name), "{}");
    const old = (now - TMP_SWEEP_AFTER_MS - 5000) / 1000;
    fs.utimesSync(path.join(dir, "old.tmp"), old, old);
    fs.utimesSync(path.join(dir, "self.tmp"), old, old);
    expect(sweep(dir, "self", now)).toEqual(["old.tmp"]);
    expect(fs.readdirSync(dir).sort()).toEqual(["fresh.tmp", "self.tmp"]);
  });

  it("is empty for a missing folder", () => {
    expect(sweep(path.join(temp(), "nope"), "self")).toEqual([]);
  });
});

describe("pidAlive", () => {
  it("is true for this process", () => {
    expect(pidAlive(process.pid)).toBe(true);
  });

  it("is false only on ESRCH", () => {
    const kill = vi.spyOn(process, "kill");
    kill.mockImplementationOnce(() => {
      throw Object.assign(new Error("no such process"), { code: "ESRCH" });
    });
    expect(pidAlive(99999)).toBe(false);
    kill.mockImplementationOnce(() => {
      throw Object.assign(new Error("not permitted"), { code: "EPERM" });
    });
    expect(pidAlive(4)).toBe(true);
  });
});
