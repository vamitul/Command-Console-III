import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const h = vi.hoisted(() => ({ openExternal: vi.fn() }));
vi.mock("uxp", () => ({ shell: { openExternal: h.openExternal } }));

import { openExternal, WEBSITE_URL } from "./external";
import manifest from "./manifest";

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  h.openExternal.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe("openExternal", () => {
  it("hands the URL to the shell, once", async () => {
    h.openExternal.mockResolvedValue(undefined);
    openExternal(WEBSITE_URL);
    await flush();
    expect(h.openExternal).toHaveBeenCalledExactlyOnceWith("https://www.krommatine.eu/");
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("a rejection (no launchProcess permission, a declined prompt) is warned, not unhandled", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    h.openExternal.mockRejectedValue(new Error("Permission denied"));
    expect(() => openExternal(WEBSITE_URL)).not.toThrow();
    await flush();
    await flush();
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      "[cc3] Could not open",
      WEBSITE_URL,
      expect.any(Error),
    );
  });

  it("a synchronous throw is warned, not thrown", () => {
    h.openExternal.mockImplementation(() => {
      throw new Error("shell unavailable");
    });
    expect(() => openExternal(WEBSITE_URL)).not.toThrow();
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("a shell that returns no promise does not throw", async () => {
    h.openExternal.mockReturnValue(undefined);
    expect(() => openExternal(WEBSITE_URL)).not.toThrow();
    await flush();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("the website is https, the one scheme the manifest lets through", () => {
    expect(new URL(WEBSITE_URL).protocol).toBe("https:");
    expect((manifest.requiredPermissions as Record<string, unknown>).launchProcess).toEqual({
      schemes: ["https"],
      extensions: [],
    });
  });
});
