import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { isHelperAnnouncement, type CallFrame, type Frame } from "../../types/agent-link";
import { FakePanel, ScanningPanel } from "./fake-panel";

/**
 * Runs the built CLI (test-setup.ts builds it) with the SDK's stdio client. A fake panel finds it
 * through its pairing file.
 */

const CLI = fileURLToPath(new URL("../dist-test/cli.js", import.meta.url));
const isCall = (f: Frame): f is CallFrame => f.t === "call";
/** The header of a PNG of 2 x 3 pixels, which is all that the helper reads. */
const PNG_2X3 = (() => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(2, 16);
  b.writeUInt32BE(3, 20);
  return b;
})();
const temps: string[] = [];
const panels: FakePanel[] = [];
const scanners: ScanningPanel[] = [];
const clients: Client[] = [];

afterEach(async () => {
  for (const p of panels.splice(0)) p.close();
  for (const p of scanners.splice(0)) p.stop();
  for (const c of clients.splice(0)) await c.close().catch(() => undefined);
  for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function dataRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc3-mcp-e2e-"));
  temps.push(root);
  fs.mkdirSync(path.join(root, "Version 20"));
  return root;
}

const agentsDir = (root: string) => path.join(root, "Version 20", "agents");
const jsonFiles = (dir: string) =>
  fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith(".json")) : [];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const textOf = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

async function announcement(root: string, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const names = fs.existsSync(agentsDir(root))
      ? fs.readdirSync(agentsDir(root)).filter((n) => n.endsWith(".json"))
      : [];
    if (names.length === 1) {
      const a: unknown = JSON.parse(fs.readFileSync(path.join(agentsDir(root), names[0]!), "utf8"));
      if (isHelperAnnouncement(a)) return a;
    }
    if (Date.now() > end) throw new Error("no announcement");
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function until(test: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function connect(root: string, env: Record<string, string> = {}): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI],
    env: { ...(process.env as Record<string, string>), CC3_MCP_DATA_ROOT: root, ...env },
    stderr: "pipe",
  });
  const client = new Client({ name: "e2e-client", version: "1.0.0" });
  clients.push(client);
  await client.connect(transport);
  return client;
}

describe("the built helper", () => {
  it("lists its tools, runs them through a panel, and leaves no file behind", async () => {
    const root = dataRoot();
    const client = await connect(root);
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual([
      "check_extendscript",
      "get_context",
      "get_history",
      "highlight",
      "inspect",
      "lookup_api",
      "outline",
      "read_guide",
      "render",
      "run_script",
      "screenshot",
      "wait_for_selection",
    ]);
    // highlight changes the user's selection and zoom.
    const readOnly = Object.fromEntries(
      tools.tools.map((t) => [t.name, t.annotations?.readOnlyHint]),
    );
    expect(readOnly.highlight).toBe(false);
    expect(readOnly.get_context).toBe(true);

    const resources = await client.listResources();
    expect(resources.resources.map((r) => r.uri)).toContain("cc3://guide/cc3");
    const guide = await client.readResource({ uri: "cc3://guide/uxp" });
    expect((guide.contents[0] as { text: string }).text).toMatch(/^# UXP scripting/);
    const check = await client.callTool({
      name: "check_extendscript",
      arguments: { code: "new Promise(f)" },
    });
    expect((check.content as { text: string }[])[0]!.text).toContain("`Promise`");
    const topics = await client.callTool({ name: "read_guide", arguments: {} });
    expect((topics.content as { text: string }[])[0]!.text).toContain("- cc3:");
    const noTopic = await client.callTool({ name: "read_guide", arguments: { topic: "x" } });
    expect(noTopic.isError).toBe(true);

    // The helper is not announced until the first call that needs the panel.
    expect(jsonFiles(agentsDir(root))).toEqual([]);
    const first = client.callTool({ name: "get_context", arguments: {} });
    let a = await announcement(root);
    await until(() => {
      a = JSON.parse(
        fs.readFileSync(path.join(agentsDir(root), `${a.helperId}.json`), "utf8"),
      ) as typeof a;
      return a.client === "e2e-client";
    });
    const sandboxFiles: string[] = [];
    const panel = await FakePanel.welcomed(a.port, a.token);
    panels.push(panel);
    void (async () => {
      for (;;) {
        const c = await panel.next(isCall, 60_000).catch(() => null);
        if (c === null) return;
        panel.send({ t: "started", id: c.id });
        // The panel writes the PNG where the helper asked.
        if (c.tool === "render") fs.writeFileSync(c.args.path, PNG_2X3);
        // The sandbox's copy and its render are files in the helper's temp folder.
        const sb = c.tool === "run_script" ? c.args.sandbox : undefined;
        if (sb !== undefined) {
          sandboxFiles.push(sb.path);
          fs.writeFileSync(sb.path, "copy");
          if (sb.render) {
            sandboxFiles.push(sb.render.path);
            fs.writeFileSync(sb.render.path, PNG_2X3);
          }
        }
        const value =
          c.tool === "run_script"
            ? sb !== undefined
              ? {
                  ok: true,
                  value: 1,
                  sandbox: { cleanedUp: true, ...(sb.render ? { render: { width: 2 } } : {}) },
                }
              : { ok: true, value: c.args.code.length }
            : c.tool === "outline"
              ? { args: c.args }
              : c.tool === "lookup_api"
                ? { text: `looked up ${c.args.query}` }
                : c.tool === "inspect"
                  ? { target: { class: "Application", specifier: null }, args: c.args }
                  : c.tool === "render"
                    ? { page: { name: "1", position: 1, count: 1 } }
                    : c.tool === "get_history"
                      ? { total: 0, offset: 0, entries: [], args: c.args }
                      : { documents: [] };
        panel.send({ t: "reply", id: c.id, ok: true, value });
      }
    })();

    const woke = await first;
    expect(woke.isError).toBeFalsy();
    expect(JSON.parse(textOf(woke))).toEqual({ documents: [] });

    const run = await client.callTool({
      name: "run_script",
      arguments: { engine: "uxp", code: "12345" },
    });
    expect(run.isError).toBeFalsy();
    expect(JSON.parse((run.content as { text: string }[])[0]!.text)).toEqual({
      ok: true,
      value: 5,
    });

    const boxed = await client.callTool({
      name: "run_script",
      arguments: { engine: "uxp", code: "1", sandbox: true, render: { page: 2 } },
    });
    expect(boxed.isError).toBeFalsy();
    const [boxImage, boxText] = boxed.content as [{ type: string; data: string }, { text: string }];
    expect(boxImage.type).toBe("image");
    expect(Buffer.from(boxImage.data, "base64")).toEqual(PNG_2X3);
    expect(JSON.parse(boxText.text)).toMatchObject({ sandbox: { cleanedUp: true } });
    expect(sandboxFiles).toHaveLength(2);
    expect(sandboxFiles[0]).toMatch(/cc3-sandbox-[0-9a-f-]+\.indd$/);
    for (const p of sandboxFiles) expect(fs.existsSync(p)).toBe(false);
    const stray = await client.callTool({
      name: "run_script",
      arguments: { engine: "uxp", code: "1", render: {} },
    });
    expect(stray.isError).toBe(true);
    expect(sandboxFiles).toHaveLength(2);
    const outlined = await client.callTool({ name: "outline", arguments: { limit: 7 } });
    expect(JSON.parse((outlined.content as { text: string }[])[0]!.text)).toEqual({
      args: { limit: 7 },
    });

    const ctx = await client.callTool({ name: "get_context", arguments: {} });
    expect(JSON.parse((ctx.content as { text: string }[])[0]!.text)).toEqual({ documents: [] });

    const look = await client.callTool({ name: "lookup_api", arguments: { query: "Page" } });
    expect((look.content as { text: string }[])[0]!.text).toBe("looked up Page");
    const insp = await client.callTool({
      name: "inspect",
      arguments: { property: "documents", offset: 1 },
    });
    expect(JSON.parse((insp.content as { text: string }[])[0]!.text)).toEqual({
      target: { class: "Application", specifier: null },
      args: { property: "documents", offset: 1 },
    });
    const badPage = await client.callTool({ name: "inspect", arguments: { limit: 0 } });
    expect(badPage.isError).toBe(true);

    const rendered = await client.callTool({ name: "render", arguments: { page: 1, size: 200 } });
    expect(rendered.isError).toBeFalsy();
    const [image, info] = rendered.content as [
      { type: string; data: string; mimeType: string },
      { text: string },
    ];
    expect(image).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(Buffer.from(image.data, "base64")).toEqual(PNG_2X3);
    expect(JSON.parse(info.text)).toMatchObject({ image: { width: 2, height: 3 } });
    const tooSmall = await client.callTool({ name: "render", arguments: { size: 50 } });
    expect(tooSmall.isError).toBe(true);

    const hist = await client.callTool({
      name: "get_history",
      arguments: { failed: true, limit: 3 },
    });
    expect(JSON.parse((hist.content as { text: string }[])[0]!.text)).toMatchObject({
      args: { failed: true, limit: 3 },
    });
    const badBy = await client.callTool({ name: "get_history", arguments: { by: "robot" } });
    expect(badBy.isError).toBe(true);

    const bad = await client.callTool({
      name: "run_script",
      arguments: { engine: "python", code: "1" },
    });
    expect(bad.isError).toBe(true);

    await client.close();
    clients.length = 0;
    await until(() => fs.readdirSync(agentsDir(root)).length === 0);
    expect((await panel.whenClosed()).code).not.toBe(0);
  });

  it("says no panel is connected when none is", async () => {
    const root = dataRoot();
    const client = await connect(root);
    const r = await client.callTool({ name: "get_context", arguments: {} });
    expect(r.isError).toBe(true);
    expect((r.content as { text: string }[])[0]!.text).toMatch(/No Command Console III panel/);
  }, 20_000);

  it("announces into a version folder created after it started", async () => {
    const root = dataRoot();
    const client = await connect(root);
    // This call wakes the helper, which stays awake although there is no panel.
    void client.callTool({ name: "get_context", arguments: {} }).catch(() => undefined);
    await announcement(root);
    fs.mkdirSync(path.join(root, "Version 21"));
    await until(() => fs.existsSync(path.join(root, "Version 21", "agents")), 8000);
    expect(fs.readdirSync(path.join(root, "Version 21", "agents"))).toHaveLength(1);
  });

  it("exits and removes its file when stdin ends", async () => {
    const root = dataRoot();
    const child = spawn(process.execPath, [CLI], {
      env: { ...process.env, CC3_MCP_DATA_ROOT: root },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const send = (m: object) => child.stdin.write(JSON.stringify(m) + "\n");
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "raw", version: "1" },
      },
    });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "get_context", arguments: {} },
    });
    await announcement(root);
    const exited = new Promise<number | null>((r) => child.once("exit", (code) => r(code)));
    child.stdin.end();
    expect(await exited).toBe(0);
    expect(fs.readdirSync(agentsDir(root))).toEqual([]);
  });

  it("links only while used: unused it never shows; idle it unlinks; the next call relinks", async () => {
    const root = dataRoot();
    const client = await connect(root, { CC3_MCP_IDLE_MS: "1000" });
    const panel = new ScanningPanel(agentsDir(root)).start();
    scanners.push(panel);
    await client.listTools();
    await client.callTool({ name: "read_guide", arguments: {} });
    await pause(1500);
    expect(jsonFiles(agentsDir(root))).toEqual([]);
    expect(panel.counts).toEqual([0]);

    const run = async (code: string) => {
      const r = await client.callTool({ name: "run_script", arguments: { engine: "uxp", code } });
      expect(r.isError).toBeFalsy();
      return JSON.parse(textOf(r)) as unknown;
    };
    expect(await run("123")).toEqual({ ok: true, value: 3 });
    expect(panel.counts).toEqual([0, 1]);
    await until(() => panel.count === 0 && jsonFiles(agentsDir(root)).length === 0, 5000);
    expect(panel.counts).toEqual([0, 1, 0]);
    expect(await run("12")).toEqual({ ok: true, value: 2 });
    expect(panel.counts).toEqual([0, 1, 0, 1]);
  }, 20_000);

  it.for([["--indesign", "2025,x"], ["--bogus"]])("refuses %j with exit 2", async (args) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    expect(await new Promise((r) => child.once("exit", (code) => r(code)))).toBe(2);
  });
});
