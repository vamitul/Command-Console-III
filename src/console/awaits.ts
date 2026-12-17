import { parse } from "acorn";

/**
 * Whether the code itself awaits, outside every nested function. Only then does the
 * engine run it as an async function, which would silently await a returned Promise instead of
 * showing it.
 * Source that does not parse gives true: the engine then reports the compile error.
 */
export function topLevelAwaits(source: string, ast = parseCommand(source)): boolean {
  return ast === null ? true : holdsAwait(ast);
}

export type CommandAst = {
  body: { type: string; start: number; end: number; expression?: { start: number; end: number } }[];
};
export function parseCommand(source: string): CommandAst | null {
  try {
    return parse(source, {
      ecmaVersion: "latest",
      sourceType: "script",
      allowAwaitOutsideFunction: true,
      allowReturnOutsideFunction: true,
      allowHashBang: true,
    }) as unknown as CommandAst;
  } catch {
    return null;
  }
}

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

function holdsAwait(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(holdsAwait);
  if (node === null || typeof node !== "object") return false;
  const n = node as { type?: unknown; await?: unknown };
  if (n.type === "AwaitExpression") return true;
  if (n.type === "ForOfStatement" && n.await === true) return true;
  if (typeof n.type === "string" && FUNCTIONS.has(n.type)) return false;
  // Classes are not skipped: their computed keys run with the command.
  return Object.values(node).some((v) => v !== null && typeof v === "object" && holdsAwait(v));
}
