import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import manifest, { asBeta, localWebview, withTelemetry } from "./manifest";

type Icon = { width: number; height: number; path: string; scale: number[]; theme: string[] };

function pngSize(file: string): { width: number; height: number } | null {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.toString("latin1", 1, 4) !== "PNG") return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

/**
 * UXP looks for `name@<scale>x.png` next to each entry's path; the build copies assets/ to
 * dist/assets/, so the repo path is the manifest path.
 */
function iconProblems(icons: Icon[], root: string): string[] {
  const problems: string[] = [];
  for (const icon of icons) {
    for (const s of icon.scale) {
      const file = path.join(root, icon.path.replace(/\.png$/, `@${s}x.png`));
      if (!fs.existsSync(file)) {
        problems.push(`missing ${path.relative(root, file)}`);
        continue;
      }
      const size = pngSize(file);
      if (size?.width !== icon.width * s || size?.height !== icon.height * s) {
        problems.push(`${path.relative(root, file)} is ${size?.width}x${size?.height}`);
      }
    }
  }
  return problems;
}

const root = path.resolve(__dirname, "..");
const panel = manifest.entrypoints.find((e) => e.type === "panel")!;
const panelIcons = (panel as { icons?: Icon[] }).icons ?? [];

describe("the manifest's icons", () => {
  it("every plugin icon file exists at every scale, at its pixel size", () => {
    expect(manifest.icons.length).toBeGreaterThan(0);
    expect(iconProblems(manifest.icons as Icon[], root)).toEqual([]);
  });

  it("every panel toolbar icon file exists at every scale, at its pixel size", () => {
    expect(panelIcons.length).toBeGreaterThan(0);
    expect(iconProblems(panelIcons, root)).toEqual([]);
  });

  it("one panel toolbar icon serves every UXP theme", () => {
    expect(panelIcons.map((i) => i.theme)).toEqual([["all"]]);
  });

  it("the shipped PNGs come from the SVG sources: one `pnpm icons` run rendered them all", () => {
    const same = (a: string, b: string) =>
      fs.readFileSync(path.join(root, a)).equals(fs.readFileSync(path.join(root, b)));
    expect(same("assets/plugin@1x.png", "design/icon/png/cc3-icon-48.png")).toBe(true);
    expect(same("assets/plugin.png", "design/icon/png/cc3-icon-48.png")).toBe(true);
    expect(same("assets/panel@1x.png", "design/icon/png/cc3-toolbar-23.png")).toBe(true);
    expect(same("assets/panel@2x.png", "design/icon/png/cc3-toolbar-46.png")).toBe(true);
    expect(same("assets/panel@2x.png", "assets/plugin@1x.png")).toBe(false);
  });

  it("reports a missing file and a file of the wrong size", () => {
    const bad: Icon[] = [
      { width: 23, height: 23, path: "assets/no-such-icon.png", scale: [1], theme: ["all"] },
      { width: 23, height: 23, path: "assets/plugin.png", scale: [1], theme: ["all"] },
    ];
    expect(iconProblems(bad, root)).toEqual([
      `missing ${path.join("assets", "no-such-icon@1x.png")}`,
      `${path.join("assets", "plugin@1x.png")} is 48x48`,
    ]);
  });
});

describe("the webview permissions", () => {
  it("dev keeps the wide values: its page comes from the local dev server", () => {
    expect(manifest.requiredPermissions.webview).toMatchObject({
      domains: "all",
      enableMessageBridge: "localAndRemote",
    });
  });

  it("every other build loads only its bundled pages: no domain; the bridge stays localAndRemote for 2025", () => {
    const m = localWebview(manifest);
    expect(m.requiredPermissions.webview).toEqual({
      allow: "yes",
      domains: [],
      enableMessageBridge: "localAndRemote",
      allowLocalRendering: "yes",
    });
    expect(m.requiredPermissions.localFileSystem).toBe("fullAccess");
    expect(manifest.requiredPermissions.webview.domains).toBe("all");
  });

  it("the beta and release manifests keep the narrowed webview", () => {
    const release = withTelemetry(asBeta(localWebview(manifest)), "https://collector.example");
    expect(release.requiredPermissions.webview).toMatchObject({
      domains: [],
      enableMessageBridge: "localAndRemote",
    });
    expect(release.requiredPermissions.webview.enableMessageBridge).not.toBe("localOnly");
    expect(release.requiredPermissions).toHaveProperty("network");
  });

  it("the panel's minimum size is 600 x 450, no default size is set", () => {
    const panel = manifest.entrypoints.find((e) => e.type === "panel") as Record<string, unknown>;
    expect(panel.minimumSize).toEqual({ width: 600, height: 450 });
    expect(panel).not.toHaveProperty("preferredFloatingSize");
    expect(panel).not.toHaveProperty("preferredDockedSize");
  });
});
