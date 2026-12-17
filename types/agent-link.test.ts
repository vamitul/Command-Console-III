import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import {
  cleanClient,
  errorReply,
  helperProof,
  hmacSha256Hex,
  newNonce,
  panelProof,
  sameHex,
  sha256,
  isHelperAnnouncement,
  isRenderPath,
  isRenderSize,
  RENDER_SIZE_DEFAULT,
  RENDER_SIZE_MAX,
  RENDER_SIZE_MIN,
  LINK_PROTOCOL,
  MAX_CLIENT_LENGTH,
  MAX_NAME_LENGTH,
  PAGE_MAX,
  MAX_REPLY_BYTES,
  parseFrame,
  replyText,
  utf8Length,
  isWaitMs,
  WAIT_TIMEOUT_DEFAULT_S,
  WAIT_TIMEOUT_MAX_S,
  type HelperAnnouncement,
} from "./agent-link";

const TOKEN = "ab".repeat(32);
const announcement: HelperAnnouncement = {
  protocol: LINK_PROTOCOL,
  helperId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
  port: 51234,
  token: TOKEN,
  pid: 4242,
  client: "claude-code",
  started: 1_760_000_000_000,
  heartbeat: 1_760_000_015_000,
};
const NONCE = "cd".repeat(32);
const PROOF = "ef".repeat(32);
const panel = { year: 2025, appVersion: "20.5.0.48", major: 20, cc3Version: "1.0.0" };

describe("isHelperAnnouncement", () => {
  it("accepts a well-formed pairing file", () => {
    expect(isHelperAnnouncement(announcement)).toBe(true);
    expect(isHelperAnnouncement({ ...announcement, extra: 1 })).toBe(true);
  });

  it.each([
    ["null", null],
    ["an array", [announcement]],
    ["a string", JSON.stringify(announcement)],
    ["no token", { ...announcement, token: undefined }],
    ["a short token", { ...announcement, token: "ab".repeat(16) }],
    ["an uppercase token", { ...announcement, token: "AB".repeat(32) }],
    ["port 0", { ...announcement, port: 0 }],
    ["port 65536", { ...announcement, port: 65536 }],
    ["a string port", { ...announcement, port: "51234" }],
    ["an empty helperId", { ...announcement, helperId: "" }],
    ["a long helperId", { ...announcement, helperId: "x".repeat(65) }],
    ["a negative pid", { ...announcement, pid: -1 }],
    ["a fractional heartbeat", { ...announcement, heartbeat: 1.5 }],
    ["a NaN started", { ...announcement, started: Number.NaN }],
    ["a numeric client", { ...announcement, client: 7 }],
    ["a string protocol", { ...announcement, protocol: "1" }],
  ])("refuses %s", (_, v) => {
    expect(isHelperAnnouncement(v)).toBe(false);
  });
});

describe("cleanClient", () => {
  it("keeps a plain name", () => {
    expect(cleanClient("claude-code")).toBe("claude-code");
  });

  it("strips control characters and trims", () => {
    expect(cleanClient("  cla\u0000ude\n-\u001bcode\u0085 ")).toBe("claude-code");
  });

  it("caps at MAX_CLIENT_LENGTH code points, never splitting a surrogate pair", () => {
    const long = "😀".repeat(MAX_CLIENT_LENGTH + 5);
    const out = cleanClient(long);
    expect(Array.from(out)).toHaveLength(MAX_CLIENT_LENGTH);
    expect(out).toBe("😀".repeat(MAX_CLIENT_LENGTH));
  });

  it.each([undefined, null, 42, {}, "", "   ", "\u0000\u0001"])("defaults %j to agent", (v) => {
    expect(cleanClient(v)).toBe("agent");
  });
});

describe("utf8Length", () => {
  it.each([
    ["", 0],
    ["abc", 3],
    ["é", 2],
    ["€", 3],
    ["😀", 4],
    ["\ud83d", 3],
    ["\ude00x", 4],
  ])("%j is %i bytes", (s, n) => {
    expect(utf8Length(s)).toBe(n);
    if (!/[\ud800-\udfff]/.test(s)) expect(utf8Length(s)).toBe(new TextEncoder().encode(s).length);
  });
});

describe("parseFrame", () => {
  const ok = (o: unknown) => expect(parseFrame(JSON.stringify(o))).toEqual(o);
  const bad = (o: unknown) => expect(parseFrame(JSON.stringify(o))).toBeNull();

  it("parses every frame kind", () => {
    ok({ t: "hello", protocol: 1, nonce: NONCE, proof: PROOF, panel });
    ok({ t: "welcome", protocol: 1, helperId: "h1", client: "claude-code", proof: PROOF });
    ok({
      t: "call",
      id: 1,
      tool: "run_script",
      args: { engine: "uxp", code: "1+1" },
      deadline: 1_760_000_000_000,
    });
    ok({ t: "call", id: 0, tool: "get_context", args: {}, deadline: 5 });
    ok({ t: "cancel", id: 3 });
    ok({ t: "started", id: 3 });
    ok({ t: "reply", id: 3, ok: true, value: null });
    ok({ t: "reply", id: 3, ok: false, error: { code: "BUSY", message: "8 outstanding" } });
    ok({ t: "ping" });
    ok({ t: "pong" });
  });

  it.each([undefined, 42, null, {}, ["x"]])("refuses a non-string %j", (v) => {
    expect(parseFrame(v)).toBeNull();
  });

  it.each(["", "{", "not json", "null", "[]", '"hello"', "42"])("refuses text %j", (s) => {
    expect(parseFrame(s)).toBeNull();
  });

  it("refuses unknown or missing kinds", () => {
    bad({});
    bad({ t: "HELLO" });
    bad({ t: "exec", id: 1 });
    bad({ t: 1 });
  });

  it("refuses a hello without a valid panel, nonce or proof", () => {
    const hello = { t: "hello", protocol: 1, nonce: NONCE, proof: PROOF, panel };
    bad({ ...hello, panel: undefined });
    bad({ ...hello, panel: { ...panel, year: "2025" } });
    bad({ ...hello, nonce: undefined });
    bad({ ...hello, nonce: "short" });
    bad({ ...hello, proof: PROOF.toUpperCase() });
    bad({ ...hello, protocol: "1" });
    // The token itself is never part of a hello: one sent as before is not a proof.
    bad({ t: "hello", protocol: 1, token: TOKEN, panel });
  });

  it("refuses a welcome without a helperId or proof", () => {
    bad({ t: "welcome", protocol: 1, helperId: "", client: "x", proof: PROOF });
    bad({ t: "welcome", protocol: 1, client: "x", proof: PROOF });
    bad({ t: "welcome", protocol: 1, helperId: "h", client: "x" });
  });

  it("refuses malformed calls", () => {
    const base = { t: "call", id: 1, deadline: 9 };
    bad({ ...base, tool: "run_script", args: { engine: "python", code: "x" } });
    bad({ ...base, tool: "run_script", args: { engine: "uxp" } });
    bad({ ...base, tool: "run_script", args: { engine: "uxp", code: 7 } });
    bad({ ...base, tool: "run_script" });
    bad({ ...base, tool: "get_context", args: [] });
    bad({ ...base, tool: "delete_everything", args: {} });
    bad({ ...base, id: -1, tool: "get_context", args: {} });
    bad({ ...base, id: 1.5, tool: "get_context", args: {} });
    bad({ t: "call", id: 1, tool: "get_context", args: {} });
  });

  it("parses lookup_api and inspect calls", () => {
    const base = { t: "call", id: 2, deadline: 9 };
    ok({ ...base, tool: "lookup_api", args: { query: "TextFrame" } });
    ok({ ...base, tool: "lookup_api", args: { query: "help:baseline", offset: 50, limit: 500 } });
    ok({ ...base, tool: "inspect", args: {} });
    ok({
      ...base,
      tool: "inspect",
      args: { target: "/document[@id=1]", property: "pages", offset: 0, limit: 1 },
    });
  });

  it("refuses malformed lookup_api and inspect calls", () => {
    const base = { t: "call", id: 2, deadline: 9 };
    const lookup = (args: unknown) => bad({ ...base, tool: "lookup_api", args });
    const inspect = (args: unknown) => bad({ ...base, tool: "inspect", args });
    lookup({});
    lookup({ query: "" });
    lookup({ query: "   " });
    lookup({ query: 7 });
    lookup({ query: "x".repeat(MAX_NAME_LENGTH + 1) });
    lookup({ query: "x", offset: -1 });
    lookup({ query: "x", offset: 1.5 });
    lookup({ query: "x", limit: 0 });
    lookup({ query: "x", limit: PAGE_MAX + 1 });
    lookup([]);
    inspect([]);
    inspect({ target: "" });
    inspect({ target: 3 });
    inspect({ property: "" });
    inspect({ target: "x".repeat(MAX_NAME_LENGTH + 1) });
    inspect({ offset: "0" });
    inspect({ limit: 0 });
    bad({ ...base, tool: "inspect" });
  });

  it("parses get_history calls", () => {
    const base = { t: "call", id: 4, deadline: 9 };
    ok({ ...base, tool: "get_history", args: {} });
    ok({
      ...base,
      tool: "get_history",
      args: { offset: 20, limit: PAGE_MAX, engine: "uxp", failed: true, by: "agent" },
    });
    ok({
      ...base,
      tool: "get_history",
      args: { engine: "extendscript", failed: false, by: "user" },
    });
  });

  it("refuses malformed get_history calls (negative)", () => {
    const base = { t: "call", id: 4, deadline: 9 };
    const history = (args: unknown) => bad({ ...base, tool: "get_history", args });
    history([]);
    history({ offset: -1 });
    history({ limit: 0 });
    history({ limit: PAGE_MAX + 1 });
    history({ engine: "es" });
    history({ failed: "yes" });
    history({ by: "agents" });
    bad({ ...base, tool: "get_history" });
  });

  it("parses render calls", () => {
    const base = { t: "call", id: 3, deadline: 9 };
    ok({ ...base, tool: "render", args: { path: "C:\\Temp\\cc3-render-1.png" } });
    ok({ ...base, tool: "render", args: { path: "/tmp/cc3-render-1.PNG" } });
    ok({
      ...base,
      tool: "render",
      args: {
        path: "C:/Temp/a.png",
        document: "/document[@id=1]",
        page: 3,
        spread: true,
        size: RENDER_SIZE_MAX,
      },
    });
  });

  it("refuses malformed render calls: the path above all (negative)", () => {
    const base = { t: "call", id: 3, deadline: 9 };
    const render = (args: unknown) => bad({ ...base, tool: "render", args });
    render({});
    render({ path: "" });
    render({ path: "cc3-render.png" });
    render({ path: "..\\cc3-render.png" });
    render({ path: "C:\\Temp\\cc3-render.exe" });
    render({ path: "C:\\Temp\\cc3-render.png.bat" });
    render({ path: "C:\\Temp\\a\nb.png" });
    render({ path: "C:\\Temp\\a\u0000.png" });
    render({ path: 7 });
    render({ path: `C:\\${"x".repeat(MAX_NAME_LENGTH)}.png` });
    const p = "C:\\Temp\\a.png";
    render({ path: p, document: "" });
    render({ path: p, page: 0 });
    render({ path: p, page: 1.5 });
    render({ path: p, spread: "yes" });
    render({ path: p, size: RENDER_SIZE_MIN - 1 });
    render({ path: p, size: RENDER_SIZE_MAX + 1 });
    render([]);
    bad({ ...base, tool: "render" });
  });

  it("parses run_script's sandbox and outline calls", () => {
    const base = { t: "call", id: 5, deadline: 9 };
    const run = (sandbox: unknown) =>
      ok({ ...base, tool: "run_script", args: { engine: "uxp", code: "1", sandbox } });
    run({ path: "C:\\Temp\\cc3-sandbox-1.indd" });
    run({ path: "/tmp/cc3-sandbox-1.INDD", document: "/document[@id=1]" });
    run({
      path: "C:/Temp/a.indd",
      render: { path: "C:/Temp/a.png", page: 2, spread: true, size: RENDER_SIZE_MIN },
    });
    ok({ ...base, tool: "outline", args: {} });
    ok({ ...base, tool: "outline", args: { document: "/document[@id=1]", limit: PAGE_MAX } });
  });

  it("refuses a malformed sandbox or outline: the paths above all (negative)", () => {
    const base = { t: "call", id: 5, deadline: 9 };
    const run = (sandbox: unknown) =>
      bad({ ...base, tool: "run_script", args: { engine: "uxp", code: "1", sandbox } });
    run(null);
    run(true);
    run({});
    run({ path: "cc3-sandbox.indd" });
    run({ path: "C:\\Temp\\a.png" });
    run({ path: "C:\\Temp\\a.indd.bat" });
    run({ path: "C:\\Temp\\a\nb.indd" });
    run({ path: "C:\\Temp\\a.indd", document: "" });
    run({ path: "C:\\Temp\\a.indd", render: {} });
    run({ path: "C:\\Temp\\a.indd", render: { path: "C:\\Temp\\a.indd" } });
    run({ path: "C:\\Temp\\a.indd", render: { path: "C:\\Temp\\a.png", page: 0 } });
    // The render is of the copy: it names no document.
    run({ path: "C:\\Temp\\a.indd", render: { path: "C:\\Temp\\a.png", document: "/d" } });
    const outline = (args: unknown) => bad({ ...base, tool: "outline", args });
    outline([]);
    outline({ document: "" });
    outline({ limit: 0 });
    outline({ limit: PAGE_MAX + 1 });
    outline({ limit: 1.5 });
    bad({ ...base, tool: "outline" });
  });

  it("parses highlight and wait_for_selection calls", () => {
    const base = { t: "call", id: 4, deadline: 9 };
    ok({ ...base, tool: "highlight", args: { target: "/document[@id=1]//rectangle[@id=9]" } });
    ok({ ...base, tool: "highlight", args: { target: "/document[@id=1]", zoom: false } });
    ok({ ...base, tool: "wait_for_selection", args: { timeoutMs: 1000 } });
    ok({ ...base, tool: "wait_for_selection", args: { timeoutMs: WAIT_TIMEOUT_MAX_S * 1000 } });
  });

  it("refuses malformed highlight and wait_for_selection calls (negative)", () => {
    const base = { t: "call", id: 4, deadline: 9 };
    const highlight = (args: unknown) => bad({ ...base, tool: "highlight", args });
    highlight({});
    highlight({ target: "" });
    highlight({ target: 7 });
    highlight({ target: "x".repeat(MAX_NAME_LENGTH + 1) });
    highlight({ target: "/document[@id=1]", zoom: "no" });
    bad({ ...base, tool: "highlight" });
    const wait = (args: unknown) => bad({ ...base, tool: "wait_for_selection", args });
    wait({});
    wait({ timeoutMs: 999 });
    wait({ timeoutMs: WAIT_TIMEOUT_MAX_S * 1000 + 1 });
    wait({ timeoutMs: 1500.5 });
    wait({ timeoutMs: "5000" });
    bad({ ...base, tool: "wait_for_selection" });
    expect(isWaitMs(WAIT_TIMEOUT_DEFAULT_S * 1000)).toBe(true);
  });

  it("isRenderPath and isRenderSize", () => {
    expect(isRenderPath("D:\\x\\y.png")).toBe(true);
    expect(isRenderPath("/Users/v/y.png")).toBe(true);
    expect(isRenderPath("D:y.png")).toBe(false);
    expect(isRenderPath("\\\\server\\share\\y.png")).toBe(false);
    expect(isRenderSize(RENDER_SIZE_DEFAULT)).toBe(true);
    expect(isRenderSize(RENDER_SIZE_MIN)).toBe(true);
    expect(isRenderSize(RENDER_SIZE_MAX + 1)).toBe(false);
    expect(isRenderSize(200.5)).toBe(false);
  });

  it("refuses malformed replies", () => {
    bad({ t: "reply", id: 1, ok: true });
    bad({ t: "reply", id: 1, ok: "yes", value: 1 });
    bad({ t: "reply", id: 1, ok: false, error: { code: "WHATEVER", message: "x" } });
    bad({ t: "reply", id: 1, ok: false, error: { code: "BUSY" } });
    bad({ t: "reply", id: 1, ok: false, error: "BUSY" });
    bad({ t: "reply", ok: true, value: 1 });
  });

  it("refuses cancel and started without a numeric id", () => {
    bad({ t: "cancel" });
    bad({ t: "started", id: "1" });
  });
});

describe("replies", () => {
  it("errorReply builds a frame parseFrame accepts", () => {
    const r = errorReply(4, "NOT_ALLOWED", "Allow agents is off");
    expect(parseFrame(JSON.stringify(r))).toEqual(r);
  });

  it("replyText passes a value through", () => {
    expect(parseFrame(replyText(2, { ok: true, value: 3 }))).toEqual({
      t: "reply",
      id: 2,
      ok: true,
      value: { ok: true, value: 3 },
    });
  });

  it("replyText answers TOO_LARGE over the limit, never the value", () => {
    const text = replyText(5, "x".repeat(MAX_REPLY_BYTES));
    expect(text.length).toBeLessThan(1000);
    const f = parseFrame(text);
    expect(f).toMatchObject({ t: "reply", id: 5, ok: false, error: { code: "TOO_LARGE" } });
  });

  it("replyText answers FAILED for a value that cannot serialize", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(parseFrame(replyText(6, cyclic))).toMatchObject({
      ok: false,
      error: { code: "FAILED" },
    });
    expect(parseFrame(replyText(7, 10n))).toMatchObject({ ok: false, error: { code: "FAILED" } });
  });
});

describe("the handshake's proofs", () => {
  it.for(["", "abc", "x".repeat(55), "x".repeat(56), "x".repeat(64), "x".repeat(1000), "Grüße 😀"])(
    "sha256 matches Node's for %j",
    (input) => {
      const ours = Buffer.from(sha256(new TextEncoder().encode(input))).toString("hex");
      expect(ours).toBe(createHash("sha256").update(input, "utf8").digest("hex"));
    },
  );

  it.for([
    ["key", "message"],
    ["", ""],
    ["k".repeat(64), "m"],
    ["k".repeat(65), "a longer message ".repeat(20)],
    [TOKEN, "cc3-panel:" + "00".repeat(32)],
  ])("hmacSha256Hex matches Node's for key %#", ([key, message]) => {
    expect(hmacSha256Hex(key!, message!)).toBe(
      createHmac("sha256", key!).update(message!).digest("hex"),
    );
  });

  it("the two proofs differ for one token and nonce, and change with each", () => {
    const n = newNonce();
    expect(panelProof(TOKEN, n)).not.toBe(helperProof(TOKEN, n));
    expect(panelProof(TOKEN, n)).not.toBe(panelProof(TOKEN, newNonce()));
    expect(panelProof(TOKEN, n)).not.toBe(panelProof("12".repeat(32), n));
    expect(panelProof(TOKEN, n)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("newNonce is 64 hex digits, fresh each time", () => {
    const a = newNonce();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(newNonce()).not.toBe(a);
  });

  it("sameHex", () => {
    expect(sameHex("abcd", "abcd")).toBe(true);
    expect(sameHex("abcd", "abce")).toBe(false);
    expect(sameHex("abcd", "abc")).toBe(false);
  });
});
