import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { CommClientBridge } from "./comm-bridge";
import { installProbe, type ProbeApi } from "./probe";
import { installMockHost, uninstallMockHost } from "../dev/mock-host";
import { PROBE_MAX_SIZE, probeEntries, probeString } from "../../../types/probe";
import type { ID_to_UI, ProbeRequest, ProbeUpload, UI_to_ID } from "../../../types/messages";

/** Resolves, never throws, whatever the host sends back or fails to. */

type Sent = { action: string; payload: unknown };
let sent: Sent[];
let probe: ProbeApi;

function fromHost(action: string, payload: unknown) {
  window.dispatchEvent(new MessageEvent("message", { data: { action, payload } }));
}

const lastRequest = () => sent.at(-1)!.payload as ProbeRequest;

describe("against a scripted host", () => {
  beforeEach(() => {
    sent = [];
    (window as any).uxpHost = { postMessage: (m: Sent) => sent.push(m) };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    probe = installProbe(new CommClientBridge<ID_to_UI, UI_to_ID>());
  });

  afterEach(() => {
    delete (window as any).uxpHost;
    delete window.__cc3Probe;
    vi.restoreAllMocks();
  });

  it("installs itself as window.__cc3Probe", () => {
    expect(window.__cc3Probe).toBe(probe);
  });

  it("fetch sends one PROBE_REQUEST and verifies an intact string", async () => {
    const result = probe.fetch("string", 1000);
    expect(sent).toHaveLength(1);
    expect(sent[0].action).toBe("PROBE_REQUEST");
    const { probeId } = lastRequest();
    expect(lastRequest()).toEqual({ probeId, shape: "string", size: 1000 });
    fromHost("PROBE_PAYLOAD", {
      probeId,
      ok: true,
      shape: "string",
      data: probeString(1000),
      length: 1000,
      buildMs: 4,
      sentAt: Date.now() - 5,
    });
    const r = await result;
    expect(r).toMatchObject({ ok: true, direction: "down", shape: "string", size: 1000 });
    expect(r).toMatchObject({ length: 1000, buildMs: 4 });
    expect(r.transitMs).toBeGreaterThanOrEqual(5);
    expect(r.problem).toBeUndefined();
  });

  it("fetch reports a truncated string, naming what is wrong", async () => {
    const result = probe.fetch("string", 1000);
    const data = probeString(999);
    fromHost("PROBE_PAYLOAD", { probeId: lastRequest().probeId, ok: true, data, length: 999 });
    expect(await result).toMatchObject({ ok: false, problem: "length 999, expected 1000" });
  });

  it("fetch reports a host that claims a different length than arrived", async () => {
    const result = probe.fetch("string", 100);
    const data = probeString(100);
    fromHost("PROBE_PAYLOAD", { probeId: lastRequest().probeId, ok: true, data, length: 200 });
    expect(await result).toMatchObject({ ok: false, problem: /host says length 200/ });
  });

  it("fetch reports entries with a bad checksum", async () => {
    const result = probe.fetch("entries", 5000);
    const data = probeEntries(5000);
    fromHost("PROBE_PAYLOAD", { probeId: lastRequest().probeId, ok: true, data, checksum: 1 });
    expect(await result).toMatchObject({ ok: false, problem: "checksum differs" });
  });

  it("fetch reports a refusal with the host's reason", async () => {
    const result = probe.fetch("string", 10);
    fromHost("PROBE_PAYLOAD", { probeId: lastRequest().probeId, ok: false, problem: "too big" });
    expect(await result).toMatchObject({ ok: false, problem: "host: too big" });
    const again = probe.fetch("string", 10);
    fromHost("PROBE_PAYLOAD", { probeId: lastRequest().probeId, ok: "yes" });
    expect(await again).toMatchObject({ ok: false, problem: "host: refused, no reason given" });
  });

  it("fetch reports a missing payload", async () => {
    const result = probe.fetch("string", 10);
    fromHost("PROBE_PAYLOAD", { probeId: lastRequest().probeId, ok: true });
    expect(await result).toMatchObject({ ok: false, problem: "data is undefined, not a string" });
  });

  it("an answer nobody is waiting for, or garbage, is dropped without a throw", async () => {
    const result = probe.fetch("string", 10, 50);
    for (const junk of [null, undefined, 42, "x", [], { probeId: "someone-else", ok: true }]) {
      expect(() => fromHost("PROBE_PAYLOAD", junk)).not.toThrow();
      expect(() => fromHost("PROBE_RECEIVED", junk)).not.toThrow();
    }
    expect(await result).toMatchObject({ ok: false, problem: "no answer within 50ms" });
    expect(() =>
      fromHost("PROBE_PAYLOAD", { probeId: lastRequest().probeId, ok: true, data: "x" }),
    ).not.toThrow();
  });

  it.for([
    [0, "size 0 is below 1"],
    [-1, "size -1 is below 1"],
    [NaN, "size NaN is not an integer"],
    ["1024", 'size "1024" is not an integer'],
    [PROBE_MAX_SIZE + 1, /over the cap/],
  ] as const)("fetch and send refuse size %j without sending anything", async ([size, problem]) => {
    for (const fn of ["fetch", "send"] as const) {
      const r = await probe[fn]("string", size as number);
      expect(r).toMatchObject({ ok: false, problem });
    }
    expect(sent).toEqual([]);
  });

  it("fetch refuses an unknown shape without sending anything", async () => {
    const r = await probe.fetch("xml" as "string", 10);
    expect(r).toMatchObject({ ok: false, problem: "unknown shape xml" });
    expect(sent).toEqual([]);
  });

  it("send posts the payload and reports the host's verdict and timings", async () => {
    const result = probe.send("string", 2000);
    const up = sent[0].payload as ProbeUpload;
    expect(sent[0].action).toBe("PROBE_UPLOAD");
    expect(up).toMatchObject({ shape: "string", size: 2000, data: probeString(2000) });
    expect(up).not.toHaveProperty("checksum");
    fromHost("PROBE_RECEIVED", {
      probeId: up.probeId,
      ok: true,
      length: 2000,
      receivedAt: Date.now() + 3,
      verifyMs: 2,
    });
    const r = await result;
    expect(r).toMatchObject({ ok: true, direction: "up", length: 2000, verifyMs: 2 });
    expect(r.transitMs).toBeGreaterThanOrEqual(3);
    expect(typeof r.buildMs).toBe("number");
    expect(typeof r.postMs).toBe("number");
  });

  it("send gives entries a checksum and reports a host's failure", async () => {
    const result = probe.send("entries", 3000);
    const up = sent[0].payload as ProbeUpload;
    expect(typeof up.checksum).toBe("number");
    fromHost("PROBE_RECEIVED", { probeId: up.probeId, ok: false, problem: "checksum differs" });
    expect(await result).toMatchObject({ ok: false, problem: "host: checksum differs" });
  });

  it("a postMessage that throws resolves as a failure, never a rejection", async () => {
    (window as any).uxpHost.postMessage = () => {
      throw new RangeError("Invalid string length");
    };
    expect(await probe.send("string", 100)).toMatchObject({
      ok: false,
      problem: "postMessage threw: Invalid string length",
    });
    delete (window as any).uxpHost;
    expect(await probe.fetch("string", 100)).toMatchObject({
      ok: false,
      problem: /^postMessage threw/,
    });
  });
});

describe("against the mock host, through the real bridge", () => {
  beforeEach(() => {
    installMockHost({ latencyMs: 0, persist: false, toolbar: false });
    probe = installProbe(new CommClientBridge<ID_to_UI, UI_to_ID>());
  });

  afterEach(() => {
    uninstallMockHost();
    delete window.__cc3Probe;
  });

  it.for(["string", "entries"] as const)("a %s round trips intact both ways", async (shape) => {
    const down = await probe.fetch(shape, 64 * 1024);
    expect(down).toMatchObject({ ok: true, direction: "down", shape });
    expect(down.length).toBeGreaterThanOrEqual(64 * 1024);
    const up = await probe.send(shape, 64 * 1024);
    expect(up).toMatchObject({ ok: true, direction: "up", shape });
  });

  it("an over-cap size the UI did not check is refused by the host", async () => {
    // Straight onto the transport, past the UI's own check.
    let answer: unknown;
    const bridge = new CommClientBridge<ID_to_UI, UI_to_ID>();
    bridge.registerReceiver("PROBE_PAYLOAD", (p) => {
      answer = p;
    });
    bridge.sendToClient("PROBE_REQUEST", {
      probeId: "raw",
      shape: "string",
      size: PROBE_MAX_SIZE + 1,
    });
    await vi.waitFor(() => expect(answer).toBeDefined());
    expect(answer).toMatchObject({ probeId: "raw", ok: false, problem: /over the cap/ });
  });
});
