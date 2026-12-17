import { describe, expect, it } from "vite-plus/test";
import { buildLabel, helpText, isSystemEntry, systemEntry } from "./console-entries";

// `:help` names the build: one file name serves every beta build, so a tester reads the version
// here for the report form.
describe("the build in :help", () => {
  it("names the plugin and its version, and marks the beta package", () => {
    expect(buildLabel("1.2.3", true)).toBe("Command Console III 1.2.3 (Beta)");
  });

  it("negative: a build that is not the beta package carries no beta mark", () => {
    expect(buildLabel("1.2.3", false)).toBe("Command Console III 1.2.3");
    expect(buildLabel("1.2.3", false)).not.toContain("Beta");
  });

  it("is :help's first line, followed by the metacommands and keys", () => {
    const lines = helpText("Command Console III 1.2.3 (Beta)").split("\n");
    expect(lines[0]).toBe("Command Console III 1.2.3 (Beta)");
    expect(lines[1]).toBe("");
    expect(lines[2]).toBe("Metacommands:");
    expect(lines).toContain("  :history clear  clear the input history");
  });

  it("the build define is package.json's version, and tests run as no beta", () => {
    expect(__CC3_VERSION__).toMatch(/^\d+\.\d+\.\d+/);
    expect(__CC3_BETA__).toBe(false);
  });
});

// One way to tell a UI-only entry; one saved before `kind` has only the sys- prefix.
describe("isSystemEntry", () => {
  it("a new system entry carries kind and is one", () => {
    const e = systemEntry("uxp", ":help", "text");
    expect(e.kind).toBe("system");
    expect(isSystemEntry(e)).toBe(true);
  });

  it("a notice is one", () => {
    expect(isSystemEntry({ requestId: "x", kind: "notice" })).toBe(true);
  });

  it("an older saved entry with only the sys- prefix still is one", () => {
    expect(isSystemEntry({ requestId: "sys-123" })).toBe(true);
  });

  it("negative: a command entry is not", () => {
    expect(isSystemEntry({ requestId: "7f3a" })).toBe(false);
    expect(isSystemEntry({ requestId: "7f3a", kind: undefined })).toBe(false);
  });
});
