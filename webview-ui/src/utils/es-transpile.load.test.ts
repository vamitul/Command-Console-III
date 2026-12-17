import { afterEach, describe, expect, it, vi } from "vite-plus/test";

/**
 * A rejection would leave the entry running and its gate shut until the panel reloaded;
 * the failed load is not kept, so the next command tries again.
 */

const REGRESSION = { tags: ["regression"] };

afterEach(() => {
  vi.doUnmock("@babel/standalone");
  vi.resetModules();
});

describe("transpileForExtendScript when Babel will not load", () => {
  it("answers with a failure, never a rejection", REGRESSION, async () => {
    vi.resetModules();
    vi.doMock("@babel/standalone", () => {
      throw new Error("chunk failed to load");
    });
    const { transpileForExtendScript, TRANSPILER_UNAVAILABLE } = await import("./es-transpile");
    const res = await transpileForExtendScript("const a = 1;");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.name).toBe("Error");
    expect(res.error.message).toContain(TRANSPILER_UNAVAILABLE);
    expect(res.error.line).toBeUndefined();
  });

  it("a later command loads it again and transpiles", REGRESSION, async () => {
    vi.resetModules();
    vi.doMock("@babel/standalone", () => {
      throw new Error("chunk failed to load");
    });
    const { transpileForExtendScript, preloadTranspiler } = await import("./es-transpile");
    // The warm-up fails too, quietly.
    preloadTranspiler();
    expect((await transpileForExtendScript("let a = 1;")).ok).toBe(false);
    vi.doUnmock("@babel/standalone");
    const res = await transpileForExtendScript("let a = 1;");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.code).not.toContain("let ");
  });
});
