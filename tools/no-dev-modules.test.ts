import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { devModulesIn, noDevModules } from "./no-dev-modules";

const dev = path.resolve("webview-ui/src/dev");
const src = path.resolve("webview-ui/src");
const id = (base: string, file: string) => path.join(base, file).replace(/\\/g, "/");

const chunk = (fileName: string, moduleIds: string[]) => ({ type: "chunk", fileName, moduleIds });

describe("no harness code in the release build", () => {
  it("finds the dev modules in each chunk, relative to the dev folder", () => {
    const bundle = {
      "main.js": chunk("main.js", [id(src, "main.tsx"), id(src, "App.tsx")]),
      "mock-host.js": chunk("mock-host.js", [id(dev, "mock-host.ts"), id(dev, "fixtures.ts")]),
      "dictionary.js": chunk("dictionary.js", [id(dev, "local/dictionary.json")]),
    };
    expect(devModulesIn(bundle, dev)).toEqual([
      { chunk: "mock-host.js", modules: ["mock-host.ts", "fixtures.ts"] },
      { chunk: "dictionary.js", modules: ["local/dictionary.json"] },
    ]);
  });

  it("reads backslashed (Windows) module ids too", () => {
    const bundle = { "a.js": chunk("a.js", [path.join(dev, "mock-host.ts").replace(/\//g, "\\")]) };
    expect(devModulesIn(bundle, dev)).toEqual([{ chunk: "a.js", modules: ["mock-host.ts"] }]);
  });

  it("on Windows, finds them whatever the case of the drive letter", () => {
    const lower = id(dev, "mock-host.ts").replace(
      /^([A-Za-z]):/,
      (_m, d: string) => `${d.toLowerCase()}:`,
    );
    const upper = id(dev, "fixtures.ts").replace(
      /^([A-Za-z]):/,
      (_m, d: string) => `${d.toUpperCase()}:`,
    );
    const bundle = { "a.js": chunk("a.js", [lower, upper]) };
    expect(devModulesIn(bundle, dev, "win32")).toEqual([
      { chunk: "a.js", modules: ["mock-host.ts", "fixtures.ts"] },
    ]);
  });

  it("elsewhere, case still counts (negative)", () => {
    const bundle = { "a.js": chunk("a.js", [id(dev, "mock-host.ts").toUpperCase()]) };
    expect(devModulesIn(bundle, dev, "darwin")).toEqual([]);
  });

  it("passes a clean bundle, assets, and a sibling folder that only starts with 'dev'", () => {
    const bundle = {
      "main.js": chunk("main.js", [id(src, "main.tsx"), id(src, "devtools/x.ts")]),
      "main.css": { type: "asset", fileName: "main.css" },
    };
    expect(devModulesIn(bundle, dev)).toEqual([]);
  });

  it("the plugin fails the build naming the chunk and module, and is silent when clean", () => {
    const plugin = noDevModules(dev);
    expect(plugin.apply).toBe("build");
    const ctx = {
      error: (message: string): never => {
        throw new Error(message);
      },
    };
    const dirty = { "d.js": chunk("d.js", [id(dev, "local/dictionary.json")]) };
    expect(() => plugin.generateBundle.call(ctx, {}, dirty)).toThrow(
      /d\.js: local\/dictionary\.json/,
    );
    const clean = { "m.js": chunk("m.js", [id(src, "main.tsx")]) };
    expect(() => plugin.generateBundle.call(ctx, {}, clean)).not.toThrow();
  });
});
