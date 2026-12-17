import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs from "fs";
import path from "path";
import { defineConfig, lazyPlugins } from "vite-plus";
import { noDevModules } from "../tools/no-dev-modules";

export default defineConfig(() => {
  return {
    // Production loads as a local file, not from a domain root: asset URLs must be relative or they
    // resolve against the filesystem root.
    base: "./",
    // The bridge size probe is built into every build but the release one.
    // `:help` names the build, so a tester can report it: one file name serves every beta build
    // (CC3-D32). `pnpm package:beta` sets CC3_PACKAGE=beta.
    define: {
      __CC3_PROBE__: JSON.stringify(process.env.MODE !== "release"),
      __CC3_VERSION__: JSON.stringify(
        JSON.parse(fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8")).version,
      ),
      __CC3_BETA__: JSON.stringify(process.env.CC3_PACKAGE === "beta"),
    },
    build: {
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, "index.html"),
          prefs: path.resolve(__dirname, "prefs.html"),
        },
      },
    },
    // noDevModules: the harness's mock host and fixtures never ship.
    plugins: lazyPlugins(() => [
      react(),
      tailwindcss(),
      noDevModules(path.resolve(__dirname, "src/dev")),
    ]),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "."),
      },
    },
    test: {
      name: "webview",
      environment: "jsdom",
      include: ["src/**/*.test.{ts,tsx}"],
      setupFiles: ["./src/test-setup.ts"],
    },
  };
});
