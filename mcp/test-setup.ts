import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Builds the CLI once per run: as published (dist/) and as the tests run it (dist-test/, which
// reads the CC3_MCP_* test variables).
export default function setup(): void {
  const cwd = fileURLToPath(new URL(".", import.meta.url));
  for (const test of ["0", "1"]) {
    const r = spawnSync("pnpm exec vp build", {
      cwd,
      shell: true,
      encoding: "utf8",
      env: { ...process.env, CC3_MCP_TEST_BUILD: test },
    });
    if (r.status !== 0) throw new Error(`cc3-mcp build failed:\n${r.stdout}${r.stderr}`);
  }
}
