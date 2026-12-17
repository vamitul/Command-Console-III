import { parseCommand } from "./awaits";
import type { PathStep, ResultPath } from "../../types/messages";

/**
 * How the code reached its result: `app.activePage.side` gives root `app` and the steps
 * `activePage` and `side`. The UI needs it to name an enum value's enum.
 *
 * The result is the last statement's value, declarations passed over, as in ExtendScript. A last
 * statement of another kind, such as an `if`, gives no path.
 */
export function resultPath(source: string): ResultPath | undefined {
  const ast = parseCommand(source) as unknown as { body: Node[] } | null;
  if (ast === null) return undefined;
  const last = [...ast.body].reverse().find((s) => !NO_VALUE.has(s.type));
  const expr =
    last?.type === "ExpressionStatement"
      ? last.expression
      : last?.type === "ReturnStatement"
        ? last.argument
        : undefined;
  return expr ? pathOf(expr) : undefined;
}

const NO_VALUE = new Set([
  "EmptyStatement",
  "VariableDeclaration",
  "FunctionDeclaration",
  "ClassDeclaration",
]);

interface Node {
  type: string;
  expression?: Node;
  argument?: Node | null;
  right?: Node;
  operator?: string;
  expressions?: Node[];
  object?: Node;
  property?: Node;
  computed?: boolean;
  callee?: Node;
  name?: string;
  value?: unknown;
}

function valueOf(node: Node): Node {
  switch (node.type) {
    case "AwaitExpression":
      return node.argument ? valueOf(node.argument) : node;
    case "AssignmentExpression":
      return node.operator === "=" && node.right ? valueOf(node.right) : node;
    case "SequenceExpression":
      return node.expressions?.length
        ? valueOf(node.expressions[node.expressions.length - 1])
        : node;
    case "ChainExpression":
      return node.expression ? valueOf(node.expression) : node;
    default:
      return node;
  }
}

function memberName(node: Node): string | undefined {
  const p = node.property;
  if (!p) return undefined;
  if (!node.computed) return p.type === "Identifier" ? p.name : undefined;
  return p.type === "Literal" && typeof p.value === "string" ? p.value : undefined;
}

function pathOf(start: Node): ResultPath | undefined {
  const steps: PathStep[] = [];
  let node: Node | undefined = valueOf(start);
  let root: string | undefined;
  while (node) {
    if (node.type === "MemberExpression") {
      const name = memberName(node);
      steps.push(name === undefined ? { kind: "index" } : { kind: "prop", name });
      node = node.object;
    } else if (node.type === "CallExpression" && node.callee?.type === "MemberExpression") {
      const name = memberName(node.callee);
      // A call through a computed key names no method: the path starts after it.
      if (name === undefined) break;
      steps.push({ kind: "call", name });
      node = node.callee.object;
    } else if (node.type === "ChainExpression" || node.type === "AwaitExpression") {
      node = node.type === "ChainExpression" ? node.expression : (node.argument ?? undefined);
    } else {
      if (node.type === "Identifier") root = node.name;
      break;
    }
  }
  if (steps.length === 0) return undefined;
  steps.reverse();
  return root === undefined ? { steps } : { root, steps };
}
