import { parseCommand, type CommandAst } from "./awaits";

/**
 * Whether a UXP command uses `$M`, which only ExtendScript has; a toast then says so.
 * Nothing survives a UXPSCRIPT call, and an object kept by the plugin would run user code
 * in the plugin's own realm.
 *
 * A command that declares its own `$M`, anywhere in it, means that one.
 */
export function usesSessionMemory(
  source: string,
  ast: CommandAst | null = parseCommand(source),
): boolean {
  if (ast === null) return false;
  const found = { used: false, declared: false };
  walk(ast, found);
  return found.used && !found.declared;
}

const NAME = "$M";

type Node = { type?: unknown; [key: string]: unknown };
const isNode = (v: unknown): v is Node => v !== null && typeof v === "object" && !Array.isArray(v);

function binds(p: unknown): boolean {
  if (!isNode(p)) return false;
  switch (p.type) {
    case "Identifier":
      return p.name === NAME;
    case "ObjectPattern":
      return (p.properties as unknown[]).some((q) =>
        isNode(q) && q.type === "RestElement" ? binds(q.argument) : isNode(q) && binds(q.value),
      );
    case "ArrayPattern":
      return (p.elements as unknown[]).some(binds);
    case "AssignmentPattern":
      return binds(p.left);
    case "RestElement":
      return binds(p.argument);
    default:
      return false;
  }
}

function declaresName(node: Node): boolean {
  switch (node.type) {
    case "VariableDeclarator":
    case "ClassDeclaration":
    case "ClassExpression":
      return binds(node.id);
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return binds(node.id) || (node.params as unknown[]).some(binds);
    case "CatchClause":
      return binds(node.param);
    default:
      return false;
  }
}

function walk(node: unknown, found: { used: boolean; declared: boolean }): void {
  if (Array.isArray(node)) {
    for (const n of node) walk(n, found);
    return;
  }
  if (!isNode(node)) return;
  if (declaresName(node)) found.declared = true;
  switch (node.type) {
    case "Identifier":
      if (node.name === NAME) found.used = true;
      return;
    // Names that are not references: a property after a dot, a key, a label.
    case "MemberExpression":
      walk(node.object, found);
      if (node.computed) walk(node.property, found);
      return;
    case "Property":
    case "PropertyDefinition":
    case "MethodDefinition":
      if (node.computed) walk(node.key, found);
      walk(node.value, found);
      return;
    case "LabeledStatement":
      walk(node.body, found);
      return;
    case "BreakStatement":
    case "ContinueStatement":
      return;
  }
  for (const [key, v] of Object.entries(node)) {
    if (key !== "type" && v !== null && typeof v === "object") walk(v, found);
  }
}
