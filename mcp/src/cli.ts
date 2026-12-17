import pkg from "../package.json" with { type: "json" };
import { parseYears } from "./folders";
import { startHelper, type Helper } from "./helper";

/** stdout is MCP's; every log goes to stderr. */

const HELP = `cc3-mcp ${pkg.version}: lets AI agents run code in Adobe InDesign through Command Console III.

Usage: cc3-mcp [--indesign 2025[,2026]]

  --indesign <years>  only these InDesign versions (default: every one CC3 has run in)
  --version           print the version
  --help              this text

Set up in Claude Code: claude mcp add cc3 -- npx -y @krommatine/cc3-mcp
In InDesign: show Command Console III, then Preferences › AI agents › Allow agents.`;

/** True only in the tests' build (vite.config.ts): the published helper reads no test variable. */
declare const __CC3_MCP_TEST__: boolean;

/** CC3_MCP_IDLE_MS, for the tests only: a positive whole number of ms, else the default. */
function idleMs(v: string | undefined): number | undefined {
  const n = Number(v);
  return v !== undefined && Number.isInteger(n) && n > 0 ? n : undefined;
}

/** The tests' data root, extra origin and idle time; none in the published build. */
const testOptions = () =>
  __CC3_MCP_TEST__
    ? {
        root: process.env.CC3_MCP_DATA_ROOT || undefined,
        testOrigin: process.env.CC3_MCP_TEST_ORIGIN || undefined,
        idleMs: idleMs(process.env.CC3_MCP_IDLE_MS),
      }
    : {};

function main(argv: string[]): void {
  let years: number[] | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      console.error(HELP);
      process.exit(0);
    }
    if (arg === "--version" || arg === "-v") {
      console.error(pkg.version);
      process.exit(0);
    }
    const value = arg.startsWith("--indesign=")
      ? arg.slice("--indesign=".length)
      : arg === "--indesign"
        ? argv[++i]
        : undefined;
    if (value !== undefined) {
      const parsed = parseYears(value);
      if (parsed === null) {
        console.error(`[cc3-mcp] --indesign takes years, e.g. 2025 or 2025,2026; got ${value}`);
        process.exit(2);
      }
      years = parsed;
      continue;
    }
    console.error(`[cc3-mcp] unknown argument ${arg}\n\n${HELP}`);
    process.exit(2);
  }

  let helper: Helper | null = null;
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(sig, () => void (helper?.shutdown(sig) ?? process.exit(0)));

  startHelper({
    version: pkg.version,
    years,
    ...testOptions(),
  }).then(
    (h) => {
      helper = h;
      console.error(`[cc3-mcp] ${pkg.version} listening on 127.0.0.1:${h.port}`);
    },
    (e: unknown) => {
      console.error(`[cc3-mcp] ${String(e)}`);
      process.exit(1);
    },
  );
}

main(process.argv.slice(2));
