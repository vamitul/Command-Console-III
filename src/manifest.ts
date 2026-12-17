import pack from "../package.json";
import { BETA_PLUGIN_ID, BETA_PLUGIN_NAME } from "./beta";

/**
 * A TS object, so it can take `pack.version` and the build's settings. vite.config.ts emits it as
 * manifest.json. Field reference: https://www.schemastore.org/uxp-manifest-5.json
 */
const manifest = {
  // A build's own id. Usage data reports under the plugin name in
  // telemetry-features.json, not under this id.
  id: "command-console-iii.dev",
  name: "Command Console III",
  version: pack.version,
  manifestVersion: 5,
  main: "index.html",

  // Rendered from design/icon/cc3-icon.svg by `pnpm icons`.
  icons: [
    {
      width: 48,
      height: 48,
      path: "assets/plugin.png",
      scale: [1, 2, 3],
      species: ["generic"],
      theme: ["all"],
    },
  ],

  host: {
    app: "ID",
    // InDesign 2025: the console, both engines and Preferences work there.
    minVersion: "20.0.0",
  },

  entrypoints: [
    {
      type: "panel",
      id: "eu.krommatine.command-console.panel",
      label: {
        default: "Command Console III",
      },
      // Every control of the Console and the Inspector is reachable at this size.
      // test/harness/min-size.test.ts proves it.
      minimumSize: { width: 600, height: 450 },

      // The toolbar icon, one for every theme.
      icons: [
        {
          width: 23,
          height: 23,
          path: "assets/panel.png",
          scale: [1, 2],
          theme: ["all"],
          species: ["toolbar"],
        },
      ],
    },
  ],

  requiredPermissions: {
    // Engine scripts run in a sandbox of their own and cannot see the plugin's storage, so they write
    // to the console's bridge file by its native path.
    localFileSystem: "fullAccess",

    // Dev loads the page from the local dev server, which needs domains "all". Every other build
    // narrows that with localWebview. allowLocalRendering loads the bundled index.html.
    webview: {
      allow: "yes",
      domains: "all",
      enableMessageBridge: "localAndRemote",
      allowLocalRendering: "yes",
    },

    // The signature line's logo and Show Documentation open krommatine.eu in the default browser
    // (CC3-T94).
    launchProcess: {
      schemes: ["https"],
      extensions: [],
    },
  },
};

/**
 * Only a release build that reports usage asks for the network, and only for the collector, the one
 * host the plugin talks to.
 */
export function withTelemetry<M extends { requiredPermissions: object }>(
  m: M,
  endpoint: string,
): M {
  return {
    ...m,
    requiredPermissions: {
      ...m.requiredPermissions,
      network: { domains: [new URL(endpoint).origin] },
    },
  };
}

/**
 * For every build but dev: the webview loads only the bundled pages, so it gets no remote domain
 * (CC3-T152). The bridge must stay `localAndRemote`: with `localOnly`, InDesign 2025 silently drops
 * every host-to-page message.
 */
export function localWebview<M extends { requiredPermissions: { webview: object } }>(m: M): M {
  return {
    ...m,
    requiredPermissions: {
      ...m.requiredPermissions,
      webview: {
        ...m.requiredPermissions.webview,
        domains: [],
      },
    },
  };
}

/**
 * The beta has its own plugin id, so UXP keeps it apart from the dev copy and usage data counts it
 * separately. The panel's entrypoint id can stay the same: it is scoped to its plugin.
 */
export function asBeta<
  M extends { id: string; name: string; entrypoints: { type: string; label: object }[] },
>(m: M): M {
  return {
    ...m,
    id: BETA_PLUGIN_ID,
    name: BETA_PLUGIN_NAME,
    entrypoints: m.entrypoints.map((e) =>
      e.type === "panel" ? { ...e, label: { default: BETA_PLUGIN_NAME } } : e,
    ),
  };
}

export default manifest;
