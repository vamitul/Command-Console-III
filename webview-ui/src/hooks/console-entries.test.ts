import { describe, expect, it } from "vite-plus/test";
import { buildLabel, helpText, isSystemEntry, systemEntry } from "./console-entries";

// `:help` names the build, so a report can give the version.
describe("the build in :help", () => {
  it("names the plugin and its version", () => {
    expect(buildLabel("1.2.3")).toBe("Command Console III 1.2.3");
  });

  it("is :help's first line, followed by the metacommands and keys", () => {
    const lines = helpText("Command Console III 1.2.3").split("\n");
    expect(lines[0]).toBe("Command Console III 1.2.3");
    expect(lines[1]).toBe("");
    expect(lines[2]).toBe("Metacommands:");
    expect(lines).toContain("  :history clear  clear the input history");
  });

  it("the build define is package.json's version", () => {
    expect(__CC3_VERSION__).toMatch(/^\d+\.\d+\.\d+/);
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
