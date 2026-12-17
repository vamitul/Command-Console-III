import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";

const read = (file: string) =>
  JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, file), "utf8"));
const helper = read("../package.json");
const plugin = read("../../package.json");

describe("the published helper package", () => {
  it("has the plugin's version, so testers report one number", () => {
    expect(helper.version).toBe(plugin.version);
  });

  it("is public on npm under the krommatine scope", () => {
    expect(helper.name).toBe("@krommatine/cc3-mcp");
    expect(helper.publishConfig).toEqual({ access: "public" });
  });

  it("ships only the built helper, with its licence beside it", () => {
    expect(helper.files).toEqual(["dist"]);
    expect(helper.bin).toEqual({ "cc3-mcp": "dist/cli.js" });
    expect(fs.existsSync(path.resolve(import.meta.dirname, "../LICENSE"))).toBe(true);
  });

  it("is MIT, in both package.json files and both LICENSE files", () => {
    expect(helper.license).toBe("MIT");
    expect(plugin.license).toBe("MIT");
    for (const dir of ["..", "../.."]) {
      const text = fs.readFileSync(path.resolve(import.meta.dirname, dir, "LICENSE"), "utf8");
      expect(text.split(/\r?\n/)[0]).toBe("MIT License");
      expect(text).toContain("Copyright (c) 2026 Krommatine Systems");
    }
  });

  it("names no other licence in the helper's README, the changelog or the README", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    for (const file of ["mcp/README.md", "CHANGELOG.md", "README.md"])
      expect(fs.readFileSync(path.join(root, file), "utf8")).not.toMatch(/[^A-Za-z]ISC[^A-Za-z]/);
  });

  it("reads no test variable in the published build", () => {
    const published = fs.readFileSync(path.resolve(import.meta.dirname, "../dist/cli.js"), "utf8");
    expect(published).not.toMatch(/CC3_MCP_/);
    // The tests' build does (negative): the variables are compiled out, not renamed.
    const tests = fs.readFileSync(path.resolve(import.meta.dirname, "../dist-test/cli.js"), "utf8");
    expect(tests).toMatch(/CC3_MCP_TEST_ORIGIN/);
  });

  it("builds before every publish, so a stale dist never ships", () => {
    expect(helper.scripts.prepublishOnly).toBe("vp build");
  });

  it("names no repository, since the plugin's is private", () => {
    expect(helper.repository).toBeUndefined();
  });
});
