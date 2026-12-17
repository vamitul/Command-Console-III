import { describe, expect, it, vi } from "vite-plus/test";
import featureFile from "../telemetry-features.json";
import { BETA_PLUGIN_ID } from "./beta";
import manifest, { asBeta, withTelemetry } from "./manifest";
import {
  AGENT_RUN_FEATURE,
  getUsage,
  INSPECTOR_PAGE_FEATURE,
  OPEN_DAY_SENDS,
  releaseTelemetry,
  runFeature,
  usageConfig,
} from "./usage";

describe("only a release build reports", () => {
  it("a test or dev build has no endpoint and no key: no client (negative)", () => {
    expect(releaseTelemetry()).toBeNull();
    expect(getUsage()).toBeNull();
  });

  it("without the release config the manifest asks for no network at all", () => {
    expect(manifest.requiredPermissions).not.toHaveProperty("network");
  });

  it("the release manifest allows the collector's origin only, the rest unchanged", () => {
    const m = withTelemetry(manifest, "https://telemetry.krommatine.eu");
    expect(m.requiredPermissions).toMatchObject({
      network: { domains: ["https://telemetry.krommatine.eu"] },
      localFileSystem: "fullAccess",
    });
    expect(manifest.requiredPermissions).not.toHaveProperty("network");
  });
});

describe("CC3's counts are its feature file's", () => {
  it("every name CC3 counts is declared, and every declared one is counted", () => {
    const counted = [
      runFeature("extendscript"),
      runFeature("uxp"),
      AGENT_RUN_FEATURE,
      INSPECTOR_PAGE_FEATURE,
    ];
    expect(Object.keys(featureFile.features).sort()).toEqual(counted.sort());
  });

  it("the config is the feature file, under its plugin ID, with every field offered", () => {
    expect(usageConfig({ endpoint: "https://e", key: "k", beta: false })).toMatchObject({
      plugin: "COMMAND_CONSOLE_III",
      features: featureFile.features,
      fields: ["versions", "coinstalled", "features"],
    });
  });
});

describe("the beta package reports as its own plugin", () => {
  it("a release build that names a plugin id reports under it", () => {
    expect(
      usageConfig({
        endpoint: "https://e",
        key: "k",
        beta: true,
        plugin: "command-console-iii.dev-beta",
      }),
    ).toMatchObject({ plugin: "command-console-iii.dev-beta", beta: true });
  });

  it("the build's plugin id survives releaseTelemetry", () => {
    vi.stubGlobal("__KTM_TELEMETRY__", {
      endpoint: "https://e/",
      key: "k",
      beta: true,
      plugin: BETA_PLUGIN_ID,
    });
    try {
      const release = releaseTelemetry()!;
      expect(release).toEqual({
        endpoint: "https://e",
        key: "k",
        beta: true,
        plugin: BETA_PLUGIN_ID,
      });
      expect(usageConfig(release).plugin).toBe(BETA_PLUGIN_ID);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a build that names no plugin id reports under the feature file's (negative)", () => {
    vi.stubGlobal("__KTM_TELEMETRY__", {
      endpoint: "https://e",
      key: "k",
      beta: false,
      plugin: "",
    });
    try {
      const release = releaseTelemetry()!;
      expect(release).not.toHaveProperty("plugin");
      expect(usageConfig(release).plugin).toBe(featureFile.plugin);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the release's files and sends the open day", () => {
    const beta = usageConfig({
      endpoint: "https://e",
      key: "k",
      beta: true,
      plugin: BETA_PLUGIN_ID,
    });
    expect(beta).toMatchObject({ storeAs: featureFile.plugin, openDaySends: OPEN_DAY_SENDS });
    expect(OPEN_DAY_SENDS).toBeGreaterThan(0);
  });
});

describe("the beta manifest", () => {
  it("has the beta id and name; everything else is the release manifest's", () => {
    const b = asBeta(manifest);
    expect(b.id).toBe(BETA_PLUGIN_ID);
    expect(b.id).toBe("command-console-iii.dev-beta");
    expect(b.name).toMatch(/Beta/);
    expect(b.version).toBe(manifest.version);
    expect(b.requiredPermissions).toEqual(manifest.requiredPermissions);
    expect(b.entrypoints[0].id).toBe(manifest.entrypoints[0].id);
    expect(b.entrypoints[0].label.default).toMatch(/Beta/);
  });

  it("negative: the dev manifest is not changed by it", () => {
    asBeta(manifest);
    expect(manifest.id).toBe("command-console-iii.dev");
    expect(manifest.name).toBe("Command Console III");
  });
});
