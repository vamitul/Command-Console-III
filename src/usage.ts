import { app } from "indesign";
import os from "os";
import pack from "../package.json";
import featureFile from "../telemetry-features.json";
import type { ConsoleEngine } from "../types/messages";
import { createTelemetry, type Telemetry, type TelemetryConfig } from "./telemetry/client";
import {
  createTelemetryIO,
  fetchPost,
  localDate,
  randomId,
  uxpTelemetryFolder,
} from "./telemetry/uxp";

/**
 * Defined by vite.config.ts from `.env.release`, and only in a release build (`pnpm build:release`,
 * KTM-D07). In every other build the client is off: no form, no file, no network.
 */
declare const __KTM_TELEMETRY__:
  | { endpoint: string; key: string; beta: boolean; plugin?: string }
  | undefined;

export interface ReleaseTelemetry {
  endpoint: string;
  key: string;
  beta: boolean;
  /** The plugin id to report as, when not the feature file's (the beta package). */
  plugin?: string;
}

export function releaseTelemetry(): ReleaseTelemetry | null {
  if (typeof __KTM_TELEMETRY__ === "undefined" || __KTM_TELEMETRY__ === null) return null;
  const { endpoint, key, beta, plugin } = __KTM_TELEMETRY__;
  if (typeof endpoint !== "string" || endpoint === "" || typeof key !== "string" || key === "")
    return null;
  return {
    endpoint: endpoint.replace(/\/+$/, ""),
    key,
    beta: beta === true,
    // Without it the beta would report under the release's id.
    ...(typeof plugin === "string" && plugin !== "" ? { plugin } : {}),
  };
}

/** How often the open day's report is sent, at start and on the hourly ticks. */
export const OPEN_DAY_SENDS = 3;

export function usageConfig(release: ReleaseTelemetry): TelemetryConfig {
  return {
    plugin: release.plugin ?? featureFile.plugin,
    endpoint: release.endpoint,
    key: release.key,
    pluginVersion: pack.version,
    fields: ["versions", "coinstalled", "features"],
    // The same file is the collector's allow-list entry.
    features: featureFile.features,
    beta: release.beta,
    // The same whatever the build reports as, so the beta and the release share one choice and one ID
    // on a machine.
    storeAs: featureFile.plugin,
    openDaySends: OPEN_DAY_SENDS,
  };
}

export const runFeature = (engine: ConsoleEngine) => `console_runs_${engine}`;
/** Counted beside the run of its engine. */
export const AGENT_RUN_FEATURE = "agent_runs";
export const INSPECTOR_PAGE_FEATURE = "inspector_pages";

let client: Telemetry | null | undefined;

export function getUsage(): Telemetry | null {
  if (client !== undefined) return client;
  client = null;
  const release = releaseTelemetry();
  const folder = release && uxpTelemetryFolder();
  if (!release || !folder) return client;
  client = createTelemetry(usageConfig(release), {
    io: createTelemetryIO(folder),
    post: fetchPost,
    today: () => localDate(),
    randomId,
    hostVersions: () => ({ indesign: app.version, platform: os.platform(), os: os.release() }),
  });
  return client;
}
