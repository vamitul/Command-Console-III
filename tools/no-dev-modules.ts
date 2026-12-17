import path from "node:path";

/**
 * Fails the build when a module from `webview-ui/src/dev/` (the browser harness) lands in any
 * emitted chunk.
 */

interface ChunkLike {
  type: string;
  fileName: string;
  moduleIds?: readonly string[];
}

const posix = (p: string) => p.replace(/\\/g, "/");

export function devModulesIn(
  bundle: Record<string, ChunkLike>,
  devDir: string,
  platform: string = process.platform,
): { chunk: string; modules: string[] }[] {
  // Windows paths ignore case: a bundler's `d:/…` is `D:/…`.
  const fold = (p: string) => (platform === "win32" ? p.toLowerCase() : p);
  const root = fold(posix(path.resolve(devDir)).replace(/\/$/, "") + "/");
  const hits: { chunk: string; modules: string[] }[] = [];
  for (const item of Object.values(bundle)) {
    if (item.type !== "chunk" || !Array.isArray(item.moduleIds)) continue;
    const modules = item.moduleIds
      .map((id) => posix(id))
      .filter((id) => fold(id).startsWith(root))
      .map((id) => id.slice(root.length));
    if (modules.length > 0) hits.push({ chunk: item.fileName, modules });
  }
  return hits;
}

export function noDevModules(devDir: string) {
  return {
    name: "cc3-no-dev-modules",
    apply: "build" as const,
    generateBundle(
      this: { error: (message: string) => never },
      _options: unknown,
      bundle: Record<string, ChunkLike>,
    ) {
      const hits = devModulesIn(bundle, devDir);
      if (hits.length === 0) return;
      const list = hits.map((h) => `  ${h.chunk}: ${h.modules.join(", ")}`).join("\n");
      this.error(`harness code from src/dev/ is in the release build:\n${list}`);
    },
  };
}
