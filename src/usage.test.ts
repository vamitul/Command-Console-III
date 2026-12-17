import { describe, expect, it, vi } from "vite-plus/test";
import featureFile from "../telemetry-features.json";
import manifest, { withTelemetry } from "./manifest";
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

describe("the build's release config", () => {
  it("reports under the feature file's plugin and sends the open day", () => {
    vi.stubGlobal("__KTM_TELEMETRY__", { endpoint: "https://e/", key: "k", beta: true });
    try {
      const release = releaseTelemetry()!;
      expect(release).toEqual({ endpoint: "https://e", key: "k", beta: true });
      expect(usageConfig(release)).toMatchObject({
        plugin: featureFile.plugin,
        openDaySends: OPEN_DAY_SENDS,
      });
      expect(OPEN_DAY_SENDS).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a config without a key is no config (negative)", () => {
    vi.stubGlobal("__KTM_TELEMETRY__", { endpoint: "https://e", key: "", beta: false });
    try {
      expect(releaseTelemetry()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
