import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  MAX_CODE_BYTES,
  WAIT_TIMEOUT_DEFAULT_S,
  type CallFrame,
  type Frame,
} from "../../types/agent-link";
import { FakePanel, PANEL_2025 } from "./fake-panel";
import { LinkServer, type PanelLink } from "./link";
import type { Capture, CaptureOutcome, CaptureRequest } from "./screenshot";
import { GUIDE, guideUri } from "./guide";
import {
  checkCode,
  getContext,
  getHistory,
  highlight,
  inspect,
  lookupApi,
  MAX_TEXT,
  noPanelMessage,
  outcomeText,
  outlineDocument,
  pickPanel,
  readGuide,
  renderPage,
  runScript,
  screenshot,
  SCREENSHOT_SIZE_DEFAULT,
  truncate,
  WAIT_GRACE_S,
  waitForSelection,
} from "./tools";

const TOKEN = "56".repeat(32);
const P2025: PanelLink = { major: 20, panel: PANEL_2025 };
const P2026: PanelLink = {
  major: 21,
  panel: { ...PANEL_2025, year: 2026, major: 21, appVersion: "21.0" },
};
const isCall = (f: Frame): f is CallFrame => f.t === "call";
const textOf = (r: { content: unknown[] }) => (r.content[0] as { text: string }).text;

const servers: LinkServer[] = [];
const panels: FakePanel[] = [];
afterEach(async () => {
  for (const p of panels.splice(0)) p.close();
  for (const s of servers.splice(0)) await s.close();
});

async function setup(answer: (c: CallFrame) => object | null, infos = [PANEL_2025]) {
  const link = new LinkServer({ token: TOKEN, helperId: "h", client: () => "test" });
  servers.push(link);
  const port = await link.start();
  for (const info of infos) {
    const p = await FakePanel.welcomed(port, TOKEN, info);
    panels.push(p);
    void (async () => {
      for (;;) {
        const c = await p.next(isCall, 60_000).catch(() => null);
        if (c === null) return;
        const reply = answer(c);
        if (reply !== null) p.send({ t: "reply", id: c.id, ...reply });
      }
    })();
  }
  // startedAt far in the past: no startup wait for a panel.
  return { link, version: "0.0.0", startedAt: 0 };
}

describe("pickPanel", () => {
  it("is the only panel when none is named", () => {
    expect(pickPanel([P2025], undefined)).toEqual({ major: 20 });
  });

  it("is the named year's", () => {
    expect(pickPanel([P2025, P2026], "2026")).toEqual({ major: 21 });
  });

  it("refuses a named year with no panel, listing those connected", () => {
    const r = pickPanel([P2025], "2026");
    expect("error" in r && r.error).toMatch(/InDesign 2026 has no .*Connected: InDesign 2025/);
  });

  it("refuses several panels and no name, listing them", () => {
    const r = pickPanel([P2025, P2026], undefined);
    expect("error" in r && r.error).toMatch(/Several InDesigns.*2025.*2026.*"indesign"/);
  });

  it("says where to turn agents on when no panel is connected", () => {
    const r = pickPanel([], undefined, [2025]);
    expect("error" in r && r.error).toBe(noPanelMessage([2025]));
    expect(noPanelMessage([2025])).toContain("Open InDesign 2025");
    expect(noPanelMessage(undefined)).toContain("Preferences › AI agents › Allow agents");
  });
});

describe("outcomeText", () => {
  it.for([
    [{ kind: "busy" }, /Too many/],
    [{ kind: "cancelled", started: false }, /did not run/],
    [{ kind: "cancelled", started: true }, /already started/],
    [{ kind: "gone", started: false }, /did not run/],
    [{ kind: "gone", started: true }, /may have finished/],
    [{ kind: "timeout", started: false }, /Did not start within 7 s.*cancelled/],
    [{ kind: "timeout", started: true }, /Still running in InDesign after 7 s/],
  ] as const)("%j is an error", ([o, re]) => {
    const r = outcomeText(o, 7, true);
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(re);
  });

  it("a panel's error reply is an error with its code", () => {
    const r = outcomeText(
      {
        kind: "reply",
        reply: { t: "reply", id: 1, ok: false, error: { code: "NOT_ALLOWED", message: "off" } },
      },
      7,
      true,
    );
    expect(r).toMatchObject({ isError: true });
    expect(textOf(r)).toBe("NOT_ALLOWED: off");
  });

  it("a run that threw is an error; one that returned is not", () => {
    const reply = (value: unknown) => ({
      kind: "reply" as const,
      reply: { t: "reply" as const, id: 1, ok: true as const, value },
    });
    expect(outcomeText(reply({ ok: false, error: "x" }), 7, true).isError).toBe(true);
    expect(outcomeText(reply({ ok: true, value: 1 }), 7, true).isError).toBeUndefined();
    // get_context's value is never a failed run, whatever its shape
    expect(outcomeText(reply({ ok: false }), 7, false).isError).toBeUndefined();
  });
});

describe("truncate", () => {
  it("keeps short text", () => {
    expect(truncate("abc")).toBe("abc");
  });

  it("cuts long text with a note", () => {
    const s = truncate("x".repeat(MAX_TEXT + 10));
    expect(s.startsWith("x".repeat(MAX_TEXT))).toBe(true);
    expect(s).toMatch(/truncated: 10 of \d+ characters/);
  });
});

describe("run_script", () => {
  it("runs on the one panel and returns its envelope", async () => {
    const opts = await setup((c) => ({ ok: true, value: { ok: true, value: c.args } }));
    const r = await runScript(opts, { engine: "uxp", code: "1+1" });
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(textOf(r))).toEqual({ ok: true, value: { engine: "uxp", code: "1+1" } });
  });

  it("is an error when the script threw", async () => {
    const opts = await setup(() => ({ ok: true, value: { ok: false, error: "boom" } }));
    expect((await runScript(opts, { engine: "extendscript", code: "throw 1" })).isError).toBe(true);
  });

  it("an ExtendScript run's answer carries the pre-check's warnings, for the step it went through", async () => {
    let babel = true;
    const opts = await setup(() => ({ ok: true, value: { ok: true, value: 1, babel } }));
    const code = "var a = x || y && z;\n/(?<=a)b/.test(s);";
    const on = await runScript(opts, { engine: "extendscript", code });
    expect(on.isError).toBeUndefined();
    expect(on.content).toHaveLength(2);
    const warnings = (on.content[1] as { text: string }).text;
    expect(warnings).toContain("Babel step on): 1 problem");
    expect(warnings).toContain("line 2:1  wrong  lookbehind");
    babel = false;
    const off = (await runScript(opts, { engine: "extendscript", code })).content[1] as {
      text: string;
    };
    expect(off.text).toContain("Babel step off): 2 problems");
  });

  it("adds no warnings to clean code, a UXP run, a refused run or an answer without babel (negative)", async () => {
    const opts = await setup((c) =>
      c.tool === "run_script" && c.args.code === "refused"
        ? { ok: false, error: { code: "NOT_ALLOWED", message: "off" } }
        : {
            ok: true,
            value: {
              ok: true,
              value: 1,
              ...(c.tool === "run_script" && c.args.code === "old" ? {} : { babel: true }),
            },
          },
    );
    const count = async (engine: "uxp" | "extendscript", code: string) =>
      (await runScript(opts, { engine, code })).content.length;
    expect(await count("extendscript", "app.name")).toBe(1);
    expect(await count("uxp", "new Promise(f)")).toBe(1);
    expect(await count("extendscript", "refused")).toBe(1);
    expect(await count("extendscript", "old")).toBe(1);
  });

  it("refuses code over the limit before sending anything", async () => {
    let calls = 0;
    const opts = await setup(() => (calls++, { ok: true, value: 1 }));
    const r = await runScript(opts, { engine: "uxp", code: "x".repeat(MAX_CODE_BYTES + 1) });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/over the \d+-byte limit/);
    expect(calls).toBe(0);
  });

  it("refuses several panels without a target, and runs on the named one", async () => {
    const opts = await setup(
      (c) => ({ ok: true, value: { ok: true, value: (c.args as { engine?: string }).engine } }),
      [P2025.panel, P2026.panel],
    );
    expect((await runScript(opts, { engine: "uxp", code: "1" })).isError).toBe(true);
    const r = await runScript(opts, { engine: "uxp", code: "1", indesign: "2026" });
    expect(r.isError).toBeUndefined();
  });

  it("times out with the cancel message when the panel never starts it", async () => {
    const opts = await setup(() => null);
    const r = await runScript(opts, { engine: "uxp", code: "1", timeoutSeconds: 1 });
    expect(textOf(r)).toMatch(/Did not start within 1 s/);
  });

  it("says no panel, after the startup wait, when none connects", async () => {
    const link = new LinkServer({ token: TOKEN, helperId: "h", client: () => "test" });
    servers.push(link);
    await link.start();
    const t = Date.now();
    const r = await runScript(
      { link, version: "0", startedAt: Date.now() - 9_000 },
      { engine: "uxp", code: "1" },
    );
    expect(Date.now() - t).toBeGreaterThan(3_000);
    expect(textOf(r)).toBe(noPanelMessage(undefined));
  });
});

describe("get_context", () => {
  it("with several panels and every one failing, is an error naming each", async () => {
    const opts = await setup(
      () => ({ ok: false, error: { code: "NOT_ALLOWED", message: "off" } }),
      [P2025.panel, P2026.panel],
    );
    const r = await getContext(opts, {});
    expect(r.isError).toBe(true);
    expect(JSON.parse(textOf(r))).toEqual([
      { indesign: { year: 2025 }, error: "NOT_ALLOWED: off" },
      { indesign: { year: 2026 }, error: "NOT_ALLOWED: off" },
    ]);
  });

  it("with several panels and one answering, is not an error", async () => {
    const opts = await setup(
      (c) => ({ ok: true, value: { id: c.id } }),
      [P2025.panel, P2026.panel],
    );
    expect((await getContext(opts, {})).isError).toBeUndefined();
  });

  it("a cancelled request says so", async () => {
    const opts = await setup(() => null);
    const abort = new AbortController();
    const out = runScript(opts, { engine: "uxp", code: "1" }, abort.signal);
    await new Promise((r) => setTimeout(r, 100));
    abort.abort();
    expect(textOf(await out)).toMatch(/Cancelled before it started/);
  });

  it("gives the one panel's context", async () => {
    const opts = await setup(() => ({ ok: true, value: { documents: [] } }));
    expect(JSON.parse(textOf(await getContext(opts, {})))).toEqual({ documents: [] });
  });

  it("gives every panel's context when several are open and none is named", async () => {
    const opts = await setup(
      (c) => (c.tool === "get_context" ? { ok: true, value: { at: "x" } } : null),
      [P2025.panel, P2026.panel],
    );
    expect(JSON.parse(textOf(await getContext(opts, {})))).toEqual([{ at: "x" }, { at: "x" }]);
  });

  it("gives an error for a refused call", async () => {
    const opts = await setup(() => ({
      ok: false,
      error: { code: "NOT_ALLOWED", message: "Allow agents is off" },
    }));
    const r = await getContext(opts, {});
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain("NOT_ALLOWED");
  });
});

describe("lookup_api", () => {
  it("sends the query and its page, and gives the panel's text as it is", async () => {
    const seen: CallFrame[] = [];
    const opts = await setup((c) => {
      seen.push(c);
      return { ok: true, value: { text: "class TextFrame\n  contents: String" } };
    });
    const r = await lookupApi(opts, { query: "TextFrame", offset: 10, limit: 5 });
    expect(r.isError).toBeUndefined();
    expect(textOf(r)).toBe("class TextFrame\n  contents: String");
    expect(seen.map((c) => [c.tool, c.args])).toEqual([
      ["lookup_api", { query: "TextFrame", offset: 10, limit: 5 }],
    ]);
  });

  it("gives the panel's refusal as an error", async () => {
    const opts = await setup(() => ({
      ok: false,
      error: { code: "FAILED", message: "The panel is generating the dictionary" },
    }));
    const r = await lookupApi(opts, { query: "x" });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe("FAILED: The panel is generating the dictionary");
  });

  it("gives an answer without text as JSON, not as text", async () => {
    const opts = await setup(() => ({ ok: true, value: { other: 1 } }));
    expect(JSON.parse(textOf(await lookupApi(opts, { query: "x" })))).toEqual({ other: 1 });
  });

  it("refuses several panels without a target", async () => {
    const opts = await setup(
      () => ({ ok: true, value: { text: "t" } }),
      [P2025.panel, P2026.panel],
    );
    expect((await lookupApi(opts, { query: "x" })).isError).toBe(true);
    expect(textOf(await lookupApi(opts, { query: "x", indesign: "2026" }))).toBe("t");
  });
});

describe("inspect", () => {
  it("sends the target, property and page, and gives the inspection as JSON", async () => {
    const seen: CallFrame[] = [];
    const inspection = { target: { class: "Document", specifier: "/document[@id=1]" }, total: 0 };
    const opts = await setup((c) => {
      seen.push(c);
      return { ok: true, value: inspection };
    });
    const r = await inspect(opts, { target: "/document[@id=1]", property: "pages", limit: 2 });
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(textOf(r))).toEqual(inspection);
    expect(seen.map((c) => [c.tool, c.args])).toEqual([
      ["inspect", { target: "/document[@id=1]", property: "pages", limit: 2 }],
    ]);
  });

  it("gives the engine's failure as an error", async () => {
    const opts = await setup(() => ({
      ok: false,
      error: { code: "FAILED", message: "Nothing has that specifier" },
    }));
    const r = await inspect(opts, { target: "/document[@id=999]" });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe("FAILED: Nothing has that specifier");
  });

  it("says no panel when none is connected", async () => {
    const link = new LinkServer({ token: TOKEN, helperId: "h", client: () => "test" });
    servers.push(link);
    await link.start();
    const r = await inspect({ link, version: "0", startedAt: 0 }, {});
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe(noPanelMessage(undefined));
  });
});

describe("get_history", () => {
  it("sends the filters and the page, and gives the panel's answer as JSON", async () => {
    const seen: CallFrame[] = [];
    const history = { total: 1, offset: 0, entries: [{ by: "user", code: "app.name" }] };
    const opts = await setup((c) => {
      seen.push(c);
      return { ok: true, value: history };
    });
    const r = await getHistory(opts, { failed: true, by: "user", engine: "uxp", limit: 5 });
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(textOf(r))).toEqual(history);
    expect(seen.map((c) => [c.tool, c.args])).toEqual([
      ["get_history", { failed: true, by: "user", engine: "uxp", limit: 5 }],
    ]);
  });

  it("gives a refusal as an error, and says no panel when none is connected (negative)", async () => {
    const opts = await setup(() => ({ ok: false, error: { code: "NOT_ALLOWED", message: "off" } }));
    const r = await getHistory(opts, {});
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe("NOT_ALLOWED: off");
    const link = new LinkServer({ token: TOKEN, helperId: "h", client: () => "test" });
    servers.push(link);
    await link.start();
    expect(textOf(await getHistory({ link, version: "0", startedAt: 0 }, {}))).toBe(
      noPanelMessage(undefined),
    );
  });
});

describe("check_extendscript", () => {
  it("checks with the Babel step on unless told it is off", () => {
    expect(textOf(checkCode({ code: "let a = 1;" }))).toContain("nothing found");
    expect(textOf(checkCode({ code: "let a = 1;", babel: false }))).toContain(
      "line 1:1  fails  `let`",
    );
  });

  it("refuses code over the limit (negative)", () => {
    const r = checkCode({ code: "x".repeat(MAX_CODE_BYTES + 1) });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/over the \d+-byte limit/);
  });
});

describe("read_guide", () => {
  it("lists the topics, cc3 first", () => {
    const list = textOf(readGuide({}));
    expect(list).toContain("start with cc3");
    for (const g of GUIDE) expect(list).toContain(`- ${g.topic}: `);
    expect(GUIDE[0]!.topic).toBe("cc3");
  });

  it("gives a topic's text; an unknown topic is an error naming the topics (negative)", () => {
    expect(textOf(readGuide({ topic: "uxp" }))).toMatch(/^# UXP scripting/);
    const r = readGuide({ topic: "nope" });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain("cc3, extendscript, uxp, dom, text, performance");
  });

  it("every topic has a title and text, under its own URI", () => {
    for (const g of GUIDE) {
      expect(g.text.startsWith(`# ${g.title}`)).toBe(true);
      expect(guideUri(g.topic)).toBe(`cc3://guide/${g.topic}`);
    }
  });
});

function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

describe("render", () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cc3-mcp-test-"));
  const rendered = {
    document: { name: "Untitled-1", specifier: "/document[@id=1]" },
    page: { name: "1", position: 1, count: 1 },
    width: 612,
    height: 792,
    resolution: 109.09,
  };

  it("names a .png in its temp folder, gives the image and what was rendered, and removes the file", async () => {
    const dir = tmp();
    const seen: CallFrame[] = [];
    const base = await setup((c) => {
      seen.push(c);
      fs.writeFileSync((c.args as { path: string }).path, png(927, 1200));
      return { ok: true, value: rendered };
    });
    const r = await renderPage({ ...base, tmpdir: dir }, { page: 1, spread: false, size: 1200 });
    expect(r.isError).toBeUndefined();
    const [image, info] = r.content as [
      { type: string; data: string; mimeType: string },
      { type: string; text: string },
    ];
    expect(image).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(Buffer.from(image.data, "base64")).toEqual(png(927, 1200));
    expect(JSON.parse(info.text)).toEqual({
      ...rendered,
      image: { width: 927, height: 1200, bytes: 33 },
    });
    const args = seen[0]!.args as { path: string };
    expect(path.dirname(args.path)).toBe(dir);
    expect(path.basename(args.path)).toMatch(/^cc3-render-[0-9a-f-]{36}\.png$/);
    expect(seen[0]!.args).toMatchObject({ page: 1, spread: false, size: 1200 });
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("gives the engine's failure as an error, and leaves no file (negative)", async () => {
    const dir = tmp();
    const base = await setup((c) => {
      fs.writeFileSync((c.args as { path: string }).path, "partial");
      return { ok: false, error: { code: "FAILED", message: "No document is open" } };
    });
    const r = await renderPage({ ...base, tmpdir: dir }, {});
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe("FAILED: No document is open");
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("an answer without its image, or with one that is not a PNG, is an error (negative)", async () => {
    const dir = tmp();
    let write: string | null = null;
    const base = await setup((c) => {
      if (write !== null) fs.writeFileSync((c.args as { path: string }).path, write);
      return { ok: true, value: rendered };
    });
    const missing = await renderPage({ ...base, tmpdir: dir }, {});
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toMatch(/^The image was not written where expected/);
    write = "not a png";
    const junk = await renderPage({ ...base, tmpdir: dir }, {});
    expect(textOf(junk)).toBe("The image written is not a PNG.");
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe("run_script's sandbox", () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cc3-mcp-test-"));
  type SandboxCall = {
    engine: string;
    code: string;
    sandbox?: {
      path: string;
      document?: string;
      render?: Record<string, unknown> & { path: string };
    };
  };

  it("names an .indd and a .png in its temp folder, answers with the image first, removes both", async () => {
    const dir = tmp();
    const seen: SandboxCall[] = [];
    const base = await setup((c) => {
      const a = c.args as SandboxCall;
      seen.push(a);
      fs.writeFileSync(a.sandbox!.path, "copy");
      fs.writeFileSync(a.sandbox!.render!.path, png(10, 20));
      return { ok: true, value: { ok: true, value: 1, sandbox: { cleanedUp: true, render: {} } } };
    });
    const r = await runScript(
      { ...base, tmpdir: dir },
      {
        engine: "uxp",
        code: "1",
        sandbox: true,
        document: "/document[@id=2]",
        render: { page: 2, size: 300 },
      },
    );
    expect(r.isError).toBeFalsy();
    const [image, info] = r.content as unknown as [
      { type: string; data: string },
      { text: string },
    ];
    expect(image.type).toBe("image");
    expect(Buffer.from(image.data, "base64")).toEqual(png(10, 20));
    expect(JSON.parse(info.text)).toMatchObject({ ok: true, sandbox: { cleanedUp: true } });
    const sb = seen[0]!.sandbox!;
    expect(path.dirname(sb.path)).toBe(dir);
    expect(path.basename(sb.path)).toMatch(/^cc3-sandbox-[0-9a-f-]{36}\.indd$/);
    expect(path.basename(sb.render!.path)).toMatch(/^cc3-sandbox-[0-9a-f-]{36}\.png$/);
    expect(sb).toMatchObject({ document: "/document[@id=2]", render: { page: 2, size: 300 } });
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("a sandbox without render sends none and gives text only", async () => {
    const dir = tmp();
    const seen: SandboxCall[] = [];
    const base = await setup((c) => {
      seen.push(c.args as SandboxCall);
      return { ok: true, value: { ok: true, value: 1, sandbox: { cleanedUp: true } } };
    });
    const r = await runScript(
      { ...base, tmpdir: dir },
      { engine: "uxp", code: "1", sandbox: true },
    );
    expect(r.content).toHaveLength(1);
    expect(seen[0]!.sandbox).toEqual({ path: expect.stringMatching(/\.indd$/) });
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("removes the copy and the image when the run fails, or the panel refuses it (negative)", async () => {
    const dir = tmp();
    let reply: object = {
      ok: true,
      value: { ok: false, error: { response: { message: "boom" } }, sandbox: { cleanedUp: true } },
    };
    const base = await setup((c) => {
      const a = c.args as SandboxCall;
      fs.writeFileSync(a.sandbox!.path, "copy");
      fs.writeFileSync(a.sandbox!.render!.path, png(1, 1));
      return reply;
    });
    const failed = await runScript(
      { ...base, tmpdir: dir },
      { engine: "extendscript", code: "x", sandbox: true, render: {} },
    );
    expect(failed.isError).toBe(true);
    // A failed run gives no image: the render is the sandbox report's, absent here.
    expect((failed.content[0] as { type: string }).type).toBe("text");
    expect(fs.readdirSync(dir)).toEqual([]);
    reply = { ok: false, error: { code: "FAILED", message: "The sandbox copy could not be made" } };
    const refused = await runScript(
      { ...base, tmpdir: dir },
      { engine: "uxp", code: "x", sandbox: true, render: {} },
    );
    expect(textOf(refused)).toBe("FAILED: The sandbox copy could not be made");
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("document or render without sandbox is refused before anything is sent (negative)", async () => {
    const seen: CallFrame[] = [];
    const base = await setup((c) => {
      seen.push(c);
      return { ok: true, value: {} };
    });
    for (const extra of [
      { document: "/document[@id=1]" },
      { render: {} },
      { sandbox: false, render: {} },
    ]) {
      const r = await runScript(base, { engine: "uxp", code: "1", ...extra });
      expect(r.isError).toBe(true);
      expect(textOf(r)).toBe("document and render go with sandbox: true only; nothing ran.");
    }
    expect(seen).toEqual([]);
  });

  it("an ordinary run carries no sandbox (negative)", async () => {
    const seen: CallFrame[] = [];
    const base = await setup((c) => {
      seen.push(c);
      return { ok: true, value: { ok: true } };
    });
    await runScript(base, { engine: "uxp", code: "1" });
    expect(seen[0]!.args).toEqual({ engine: "uxp", code: "1" });
  });
});

describe("outline", () => {
  it("passes the document and the limit on, and answers the outline as JSON", async () => {
    const seen: CallFrame[] = [];
    const base = await setup((c) => {
      seen.push(c);
      return { ok: true, value: { ms: 3 } };
    });
    const r = await outlineDocument(base, { document: "/document[@id=1]", limit: 4 });
    expect(JSON.parse(textOf(r))).toEqual({ ms: 3 });
    expect(seen[0]).toMatchObject({
      tool: "outline",
      args: { document: "/document[@id=1]", limit: 4 },
    });
  });

  it("gives the panel's failure as an error (negative)", async () => {
    const base = await setup(() => ({
      ok: false,
      error: { code: "FAILED", message: "No document is open" },
    }));
    const r = await outlineDocument(base, {});
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe("FAILED: No document is open");
  });
});

describe("screenshot", () => {
  const ok = (over: object = {}) => ({
    ok: true as const,
    major: 20,
    version: "20.5.5.119",
    width: 1600,
    height: 868,
    sourceWidth: 3828,
    sourceHeight: 2076,
    windows: [{ class: "#32770", title: "Script Alert", texts: ["OK", "Hello"] }],
    ...over,
  });
  const noPanels = () => {
    const link = new LinkServer({ token: TOKEN, helperId: "h", client: () => "test" });
    servers.push(link);
    return link;
  };

  it("captures, gives the image and the windows, and removes the file", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc3-mcp-test-"));
    const reqs: CaptureRequest[] = [];
    const capture: Capture = async (req) => {
      reqs.push(req);
      fs.writeFileSync(req.out, png(1600, 868));
      return ok();
    };
    const r = await screenshot(
      { link: noPanels(), version: "0", platform: "win32", tmpdir: dir, capture },
      { indesign: "2025", size: 1600 },
    );
    expect(r.isError).toBeUndefined();
    expect(reqs).toMatchObject([{ major: 20, size: 1600 }]);
    expect(path.basename(reqs[0]!.out)).toMatch(/^cc3-screenshot-.*\.png$/);
    expect(JSON.parse((r.content[1] as { text: string }).text)).toEqual({
      indesign: { year: 2025, version: "20.5.5.119" },
      window: { width: 3828, height: 2076 },
      windows: [{ class: "#32770", title: "Script Alert", texts: ["OK", "Hello"] }],
      image: { width: 1600, height: 868, bytes: 33 },
    });
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("asks for the one panel's InDesign, else any one, at the default size", async () => {
    const reqs: CaptureRequest[] = [];
    const capture: Capture = async (req) => {
      reqs.push(req);
      return { ok: false, error: "none" };
    };
    const base = await setup(() => null, [P2026.panel]);
    await screenshot({ ...base, platform: "win32", capture }, {});
    await screenshot({ link: noPanels(), version: "0", platform: "win32", capture }, {});
    expect(reqs.map((r) => [r.major, r.size])).toEqual([
      [21, SCREENSHOT_SIZE_DEFAULT],
      [0, SCREENSHOT_SIZE_DEFAULT],
    ]);
  });

  it("says why there is no capture, in words (negative)", async () => {
    const answer = async (o: CaptureOutcome, indesign?: string) =>
      textOf(
        await screenshot(
          { link: noPanels(), version: "0", platform: "win32", capture: async () => o },
          { indesign },
        ),
      );
    expect(await answer({ ok: false, error: "none" })).toBe("InDesign is not running.");
    expect(await answer({ ok: false, error: "missing", majors: [21, 20] }, "2027")).toBe(
      "InDesign 2027 is not running. Running: InDesign 2025, 2026.",
    );
    expect(await answer({ ok: false, error: "several", majors: [20, 21] })).toBe(
      'Several InDesigns are running (2025, 2026); name one with "indesign".',
    );
    expect(await answer({ ok: false, error: "minimised" }, "2025")).toBe(
      "InDesign 2025 is minimised: its window must be restored to be captured.",
    );
    expect(await answer({ ok: false, error: "failed", message: "boom" })).toBe(
      "The capture failed: boom",
    );
    expect(await answer(ok())).toMatch(/^The image was not written where expected/);
  });

  it("is Windows only for now (negative)", async () => {
    const capture = vi.fn();
    const r = await screenshot({ link: noPanels(), version: "0", platform: "darwin", capture }, {});
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/^screenshot works on Windows only for now/);
    expect(capture).not.toHaveBeenCalled();
  });
});

describe("highlight", () => {
  it("sends the target and the zoom, and gives what was shown as JSON", async () => {
    const seen: CallFrame[] = [];
    const shown = { kind: "item", selected: true, page: "3", zoomed: true, zoom: 610 };
    const opts = await setup((c) => {
      seen.push(c);
      return { ok: true, value: shown };
    });
    const r = await highlight(opts, { target: "/document[@id=1]//rectangle[@id=9]", zoom: false });
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(textOf(r))).toEqual(shown);
    expect(seen.map((c) => [c.tool, c.args])).toEqual([
      ["highlight", { target: "/document[@id=1]//rectangle[@id=9]", zoom: false }],
    ]);
  });

  it("gives the engine's failure as an error, and says no panel when none is connected (negative)", async () => {
    const opts = await setup(() => ({
      ok: false,
      error: { code: "FAILED", message: "Nothing has that specifier" },
    }));
    const r = await highlight(opts, { target: "/document[@id=999]" });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe("FAILED: Nothing has that specifier");
    const link = new LinkServer({ token: TOKEN, helperId: "h", client: () => "test" });
    servers.push(link);
    await link.start();
    expect(textOf(await highlight({ link, version: "0", startedAt: 0 }, { target: "/x" }))).toBe(
      noPanelMessage(undefined),
    );
  });
});

describe("wait_for_selection", () => {
  it("asks the panel to wait the time given, with a later deadline of its own, and gives the selection", async () => {
    const seen: CallFrame[] = [];
    const answer = {
      selected: true,
      document: { name: "a.indd", specifier: "/document[@id=1]" },
      selection: { total: 1, items: [{ constructorName: "Rectangle", specifier: "/r" }] },
    };
    const opts = await setup((c) => {
      seen.push(c);
      return { ok: true, value: answer };
    });
    const t = Date.now();
    const r = await waitForSelection(opts, { timeoutSeconds: 30 });
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(textOf(r))).toEqual(answer);
    expect(seen.map((c) => [c.tool, c.args])).toEqual([
      ["wait_for_selection", { timeoutMs: 30_000 }],
    ]);
    expect(seen[0]!.deadline).toBeGreaterThanOrEqual(t + (30 + WAIT_GRACE_S) * 1000);
  });

  it("waits the default time when none is given", async () => {
    const seen: CallFrame[] = [];
    const opts = await setup((c) => {
      seen.push(c);
      return { ok: true, value: { selected: false, reason: "timeout" } };
    });
    await waitForSelection(opts, {});
    expect(seen[0]!.args).toEqual({ timeoutMs: WAIT_TIMEOUT_DEFAULT_S * 1000 });
  });

  it("no selection is an error saying why: timed out, or cancelled by the user (negative)", async () => {
    const opts = await setup((c) => ({
      ok: true,
      value: {
        selected: false,
        reason: (c.args as { timeoutMs: number }).timeoutMs === 5000 ? "cancelled" : "timeout",
      },
    }));
    const timedOut = await waitForSelection(opts, { timeoutSeconds: 7 });
    expect(timedOut.isError).toBe(true);
    expect(textOf(timedOut)).toBe("No selection: nothing was selected in InDesign within 7 s.");
    const cancelled = await waitForSelection(opts, { timeoutSeconds: 5 });
    expect(cancelled.isError).toBe(true);
    expect(textOf(cancelled)).toBe("No selection: the user pressed Cancel in the console.");
  });

  it("gives a refusal as an error (negative)", async () => {
    const opts = await setup(() => ({
      ok: false,
      error: { code: "BUSY", message: "An agent is already waiting" },
    }));
    const r = await waitForSelection(opts, { timeoutSeconds: 5 });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe("BUSY: An agent is already waiting");
  });
});
