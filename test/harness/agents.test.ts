// The real helper, built from mcp/ and driven by the MCP SDK's stdio client, announces itself in a
// temp data folder. The page gets its port and token in `?agent=`, as the host would send them, and
// links over a real WebSocket.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect } from "vite-plus/test";
import { isHelperAnnouncement, type HelperAnnouncement } from "../../types/agent-link";
import { it } from "../support/ui";

const MCP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../mcp");
const CLI = path.join(MCP, "dist-test", "cli.js");
const CLIENT = "harness-client";

let root: string;
let client: Client | null = null;

beforeAll(() => {
  // The tests' build reads the CC3_MCP_* test variables.
  const r = spawnSync("pnpm exec vp build", {
    cwd: MCP,
    shell: true,
    encoding: "utf8",
    env: { ...process.env, CC3_MCP_TEST_BUILD: "1" },
  });
  if (r.status !== 0) throw new Error(`cc3-mcp build failed:\n${r.stdout}${r.stderr}`);
  root = fs.mkdtempSync(path.join(os.tmpdir(), "cc3-harness-agents-"));
  // The mock host is InDesign 2026, version 21.
  fs.mkdirSync(path.join(root, "Version 21"));
}, 60_000);

afterAll(async () => {
  await client?.close().catch(() => undefined);
  fs.rmSync(root, { recursive: true, force: true });
});

async function announcement(): Promise<HelperAnnouncement> {
  const dir = path.join(root, "Version 21", "agents");
  for (let i = 0; i < 100; i++) {
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith(".json")) : [];
    if (names.length === 1) {
      const a: unknown = JSON.parse(fs.readFileSync(path.join(dir, names[0]!), "utf8"));
      if (isHelperAnnouncement(a) && a.client === CLIENT) return a;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("the helper never announced itself");
}

const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

describe("an agent through the real helper", () => {
  it("links, runs code as an agent entry, reads the context; off unlinks", async ({ panel }) => {
    const origin = new URL(panel.page.url()).origin;
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI],
      env: {
        ...(process.env as Record<string, string>),
        CC3_MCP_DATA_ROOT: root,
        CC3_MCP_TEST_ORIGIN: origin,
      },
      stderr: "pipe",
    });
    client = new Client({ name: CLIENT, version: "1.0.0" });
    await client.connect(transport);
    // The helper announces itself only when a tool needs the panel; this call wakes it. The page
    // links only later, so the answer does not matter here.
    void client.callTool({ name: "get_context", arguments: {} }).catch(() => undefined);
    const a = await announcement();

    const url = new URL(panel.page.url());
    url.search = `?agent=${a.port}:${a.token}:${a.client}`;
    await panel.page.goto(url.toString());
    await panel.page.locator(".cm-content").waitFor();
    const chip = panel.page.locator("[data-agents]");
    // Agents are not allowed by default, so the helper is not listed and nothing links.
    await panel.page.waitForTimeout(500);
    expect(await chip.count()).toBe(0);

    await panel.setAllowAgents(true);
    await expect.poll(() => chip.textContent(), { timeout: 10_000 }).toBe(CLIENT);

    const run = await client.callTool({
      name: "run_script",
      arguments: { engine: "uxp", code: "6 * 7" },
    });
    expect(run.isError).toBeFalsy();
    expect(JSON.parse(text(run))).toMatchObject({
      ok: true,
      value: { dataType: "NUMBER", response: 42 },
    });
    const mark = panel.page.locator("[data-origin=agent]").last();
    await expect.poll(() => mark.textContent()).toBe(CLIENT);

    const ctx = await client.callTool({ name: "get_context", arguments: {} });
    expect(JSON.parse(text(ctx))).toMatchObject({
      documents: [{ name: "Untitled-1" }],
      selection: { items: [{ constructorName: "TextFrame" }] },
    });

    // lookup_api answers from the page's dictionary, inspect through the host.
    const look = await client.callTool({
      name: "lookup_api",
      arguments: { query: "Justification" },
    });
    expect(look.isError).toBeFalsy();
    expect(text(look)).toContain("\nenum Justification\n");
    expect(text(look)).toContain("LEFT_ALIGN = 1818584692 ('left') — Left aligns the text.");
    const member = await client.callTool({
      name: "lookup_api",
      arguments: { query: "TextFrame.move" },
    });
    expect(text(member)).toContain("\nArguments:\n  to?: ");
    const props = await client.callTool({ name: "inspect", arguments: {} });
    expect(JSON.parse(text(props))).toMatchObject({
      kind: "properties",
      properties: [{ name: "documents", value: { collection: "Documents", length: 1 } }, {}, {}],
    });
    const docs = await client.callTool({ name: "inspect", arguments: { property: "documents" } });
    expect(JSON.parse(text(docs))).toMatchObject({
      kind: "items",
      items: [{ index: 0, value: { object: "Document", specifier: "/document[@id=1]" } }],
    });
    // render reaches the host, but the mock host cannot export, so its error comes back as the
    // tool's.
    const rendered = await client.callTool({ name: "render", arguments: { page: 1 } });
    expect(rendered.isError).toBe(true);
    expect(text(rendered)).toBe("FAILED: The browser harness has no InDesign to render with");
    // wait_for_selection waits beside highlight, ignores the highlight's own selection event, and
    // ends on the user's click or Cancel.
    const shown = await client.callTool({
      name: "highlight",
      arguments: { target: "/document[@id=1]//text-frame[@id=231]" },
    });
    expect(shown.isError).toBeFalsy();
    expect(JSON.parse(text(shown))).toMatchObject({ kind: "item", selected: true, zoomed: true });
    const gone = await client.callTool({ name: "highlight", arguments: { target: "/x" } });
    expect(gone.isError).toBe(true);
    expect(text(gone)).toMatch(/^FAILED: Nothing has that specifier/);

    const waitLine = panel.page.locator("[data-agent-wait]");
    const waited = client.callTool({
      name: "wait_for_selection",
      arguments: { timeoutSeconds: 30 },
    });
    await expect.poll(() => waitLine.getAttribute("data-agent-wait")).toBe(CLIENT);
    await expect(waitLine.textContent()).resolves.toContain("is waiting for you to select");
    await client.callTool({
      name: "highlight",
      arguments: { target: "/document[@id=1]//text-frame[@id=231]" },
    });
    await panel.page.waitForTimeout(300);
    expect(await waitLine.count()).toBe(1);
    await panel.page.waitForTimeout(1000);
    await panel.page.evaluate(() =>
      (window as unknown as { __cc3MockSelect(l: string): void }).__cc3MockSelect("TextFrame"),
    );
    const picked = await waited;
    expect(picked.isError).toBeFalsy();
    expect(JSON.parse(text(picked))).toMatchObject({
      selected: true,
      document: { name: "Untitled-1" },
      selection: { items: [{ constructorName: "TextFrame" }] },
    });
    await expect.poll(() => waitLine.count()).toBe(0);

    const cancelled = client.callTool({ name: "wait_for_selection", arguments: {} });
    await waitLine.getByRole("button", { name: "Cancel" }).click();
    const no = await cancelled;
    expect(no.isError).toBe(true);
    expect(text(no)).toBe("No selection: the user pressed Cancel in the console.");
    await expect.poll(() => waitLine.count()).toBe(0);

    // None of these calls shows in the console: the run's entry is still the only one.
    await expect.poll(() => panel.page.locator("[data-origin=agent]").count()).toBe(1);

    // With agents off, the host lists no helper, the link closes, and the agent is told where to
    // turn it on.
    await panel.setAllowAgents(false);
    await expect.poll(() => chip.count(), { timeout: 10_000 }).toBe(0);
    const refused = await client.callTool({ name: "get_context", arguments: {} });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toMatch(/Allow agents/);
  }, 60_000);
});
