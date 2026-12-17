// Serves webview-ui with its own config for the run. The server always stops at the end:
// a stale dev server once made the machine unresponsive.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite-plus";
import type { TestProject } from "vite-plus/test/node";
import { provide } from "./provided";

const WEBVIEW = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../webview-ui");

export default async function setup(project: TestProject) {
  const server = await createServer({
    root: WEBVIEW,
    configFile: path.join(WEBVIEW, "vite.config.ts"),
    logLevel: "warn",
    server: { host: "127.0.0.1", port: 7616, strictPort: false },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error("the harness dev server has no local URL");
  try {
    await warm(url);
  } catch (e) {
    await server.close();
    throw e;
  }
  provide(project, "target", { kind: "harness", url });
  return () => server.close();
}

// Cold, Vite transforms the whole UI on first request: every file loading it at once took up to 26
// s under CPU contention, inside the first case's 30 s budget.
export async function warm(url: string, timeout = 120000) {
  const browser = await chromium.launch({
    channel: process.env.CC3_BROWSER_CHANNEL ?? "msedge",
    headless: true,
  });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    await page.locator(".cm-content").waitFor({ timeout });
  } finally {
    await browser.close();
  }
}
