import { defineConfig, loadEnv, UserConfig, lazyPlugins } from "vite-plus";
import path from "node:path";
import type { Plugin, ConfigEnv } from "vite-plus";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { BETA_PLUGIN_ID } from "./src/beta";

/** Set by `pnpm package:beta`. */
const isBeta = process.env.CC3_PACKAGE === "beta";

/** The webview build to copy. tools/package-beta.js makes its own. */
const webviewDist = process.env.CC3_WEBVIEW_DIST ?? "./webview-ui/dist";

const env = loadEnv("", process.cwd(), "");

// Vite's `command` cannot tell the two apart. Both are builds, because UXP cannot load a plugin
// from a dev server.
const isDev = process.env.MODE !== "build" && process.env.MODE !== "release";

/**
 * Only a release build gets the collector's endpoint and key, from `.env.release`, which is never
 * committed. In every other build the usage-data client is off.
 */
function releaseTelemetry() {
  if (process.env.MODE !== "release") return null;
  const r = loadEnv("release", process.cwd(), "KTM_");
  const endpoint = r.KTM_TELEMETRY_ENDPOINT ?? "";
  const key = r.KTM_TELEMETRY_KEY ?? "";
  if (!/^https?:\/\/[^/\s]+\/?$/.test(endpoint) || key === "")
    throw new Error(
      "pnpm build:release needs KTM_TELEMETRY_ENDPOINT (an origin) and KTM_TELEMETRY_KEY in .env.release",
    );
  return {
    endpoint: endpoint.replace(/\/+$/, ""),
    key,
    // The beta reports as a plugin of its own, so the collector counts it apart.
    beta: isBeta || r.KTM_TELEMETRY_BETA === "1",
    ...(isBeta ? { plugin: BETA_PLUGIN_ID } : {}),
  };
}
const telemetry = releaseTelemetry();
/** Every build but the release one has the bridge size probe. */
const probeDefine = { __CC3_PROBE__: JSON.stringify(process.env.MODE !== "release") };

const rolldownPluginUxpPrep = async (): Promise<Plugin> => {
  const projectRoot = process.cwd();
  const manifest = await import("./src/manifest");

  return {
    name: "rolldown-plugin-uxp-prep",

    outputOptions(options) {
      const originalTransform = options.sourcemapPathTransform;
      options.sourcemapPathTransform = (relativeSourcePath, sourcemapPath) => {
        let finalPath = relativeSourcePath;

        if (typeof originalTransform === "function") {
          finalPath = originalTransform(relativeSourcePath, sourcemapPath) || finalPath;
        }

        const mapDir = path.dirname(sourcemapPath);

        const absoluteSourcePath = path.resolve(mapDir, finalPath);
        const relativeToRoot = path.relative(projectRoot, absoluteSourcePath);
        const cleanPath = relativeToRoot.replace(/\\/g, "/");

        return `uxp-plugin://${cleanPath}`;
      };

      return options;
    },

    generateBundle(options, bundle) {
      for (const fileName in bundle) {
        const chunk = bundle[fileName];

        if (chunk.type === "chunk" && chunk.map) {
          const sourceURLComment = `//# sourceURL=uxp-script://dist/${fileName}`;
          chunk.code = `${chunk.code}\n${sourceURLComment}`;
        }
      }

      const base0 = manifest.default || manifest;
      const base1 = isDev ? base0 : manifest.localWebview(base0);
      const base = isBeta ? manifest.asBeta(base1) : base1;
      const manifestData = telemetry ? manifest.withTelemetry(base, telemetry.endpoint) : base;

      this.emitFile({
        type: "asset",
        fileName: "manifest.json",
        source: JSON.stringify(manifestData, null, 2),
      });
    },
  };
};

// A development build loads the panel's page from webview-ui's dev server. Production loads the
// copied build, which the manifest's `allowLocalRendering` permits.
const rolldownPluginUxpHtml = (): Plugin => {
  return {
    name: "rollup-plugin-uxp-html",
    transformIndexHtml(html) {
      const webviewSrc = isDev ? `http://127.0.0.1:${env.PORT}` : "./webview/index.html";
      return html
        .replaceAll("%WEBVIEW_SRC%", webviewSrc)
        .replaceAll('<script type="module" crossorigin', "<script");
    },
  };
};

export default defineConfig(async ({ command }: ConfigEnv): Promise<UserConfig> => {
  const test = {
    tags: [
      {
        name: "regression",
        description: "Pins a fixed defect or a measured finding",
      },
    ],
    projects: [
      {
        // These two modules exist only inside UXP. Tests replace the stubs with vi.mock.
        resolve: {
          alias: {
            indesign: path.resolve("test/support/host-stubs/indesign.ts"),
            uxp: path.resolve("test/support/host-stubs/uxp.ts"),
          },
        },
        test: {
          name: "host",
          // Unit tests run the sources unbuilt, and this turns the probe on for them.
          setupFiles: ["test/support/probe-flag.ts"],
          environment: "jsdom" as const,
          include: ["src/**/*.test.ts", "types/**/*.test.ts", "tools/**/*.test.ts"],
        },
      },
      "webview-ui",
      "mcp",
      {
        test: {
          name: "harness",
          // The tests in test/harness/ would wipe or flood the real panel's history.
          include: ["test/ui/**/*.test.ts", "test/harness/**/*.test.ts"],
          globalSetup: ["test/support/harness-setup.ts"],
          // With one worker per core, tests time out on a loaded machine.
          maxWorkers: 4,
          sequence: { groupOrder: 1 },
          testTimeout: 30000,
        },
      },
    ],
  };

  const fmt = {
    ignorePatterns: [],
  };

  const lint: UserConfig["lint"] = {
    ignorePatterns: [],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  };

  // `vp test` runs with this command, and silently finds no tests if `test` is missing here.
  if (command === "serve") {
    return {
      fmt,
      test,
      define: probeDefine,
      lint,
    };
  }

  return {
    fmt,
    test,
    lint,
    plugins: lazyPlugins(() => [
      rolldownPluginUxpPrep(),
      rolldownPluginUxpHtml(),
      viteStaticCopy({
        targets: [
          { src: "./assets/*", dest: "." },
          // The webview must be built already, so root's `build` script builds it first.
          ...(isDev
            ? []
            : [
                {
                  src: `${webviewDist}/**/*`,
                  dest: "webview",
                  rename: {
                    stripBase: webviewDist.split("/").filter((s) => s !== "." && s !== "").length,
                  },
                },
                // The fonts' licence (SIL OFL 1.1) must travel with them, and Vite bundles only
                // the font files.
                {
                  src: "./webview-ui/fonts/*/{LICENSE*,OFL.txt,README.md}",
                  dest: "webview/fonts",
                  rename: { stripBase: 2 },
                },
              ]),
        ],
      }),
    ]),
    define: {
      ...probeDefine,
      __KTM_TELEMETRY__: telemetry ? JSON.stringify(telemetry) : "undefined",
    },
    build: {
      minify: !isDev,
      sourcemap: "inline",
      rolldownOptions: {
        external: ["uxp", "os", "fs", "indesign"],
        output: {
          format: "cjs",
        },
      },
    },
  };
});
