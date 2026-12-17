import { builtinModules } from "node:module";
import path from "node:path";
import { defineConfig } from "vite-plus";
import pkg from "./package.json" with { type: "json" };

// One Node ES module with a shebang; the shared protocol (../types/agent-link.ts) is inlined.
// CC3_MCP_TEST_BUILD=1 builds dist-test/: only it reads the CC3_MCP_* test variables.
const testBuild = process.env.CC3_MCP_TEST_BUILD === "1";
const external = [
  ...Object.keys(pkg.dependencies),
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];

export default defineConfig({
  define: { __CC3_MCP_TEST__: JSON.stringify(testBuild) },
  build: {
    outDir: testBuild ? "dist-test" : "dist",
    target: "node20",
    ssr: true,
    emptyOutDir: true,
    minify: false,
    rolldownOptions: {
      input: path.resolve(import.meta.dirname, "src/cli.ts"),
      external: (id: string) => external.some((e) => id === e || id.startsWith(`${e}/`)),
      output: {
        format: "es",
        entryFileNames: "cli.js",
        banner: "#!/usr/bin/env node",
      },
    },
  },
  test: {
    name: "mcp",
    environment: "node",
    include: ["src/**/*.test.ts"],
    globalSetup: ["./test-setup.ts"],
    testTimeout: 20000,
  },
});
