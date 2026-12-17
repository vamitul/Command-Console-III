// Static checks that source is ES3 and groups a nested ternary or an `&&` in an `||` in
// parentheses, used on the engine scripts and on Babel's output. They
// parse with acorn, so a `?` or a `let` inside a string, a comment or a regex literal is never a
// hit.
import { parse, tokenizer } from "acorn";

type AstNode = { type: string; start: number; loc: { start: { line: number } } } & Record<
  string,
  unknown
>;

export function parseEs3(source: string): AstNode {
  return parse(source, {
    ecmaVersion: 3,
    sourceType: "script",
    // ExtendScript accepts reserved words as property names (`o.default`).
    allowReserved: true,
    // Keep parentheses as ParenthesizedExpression nodes: the grouping check is about them.
    preserveParens: true,
    locations: true,
  }) as unknown as AstNode;
}

function walk(node: unknown, visit: (n: AstNode) => void): void {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (!node || typeof node !== "object" || typeof (node as AstNode).type !== "string") return;
  visit(node as AstNode);
  for (const [key, value] of Object.entries(node)) {
    if (key !== "loc" && value && typeof value === "object") walk(value, visit);
  }
}

export interface TernaryHit {
  branch: "then" | "else";
  line: number;
  text: string;
}

/**
 * ExtendScript groups `?:` left to right. Without parentheses, a ternary in the else branch
 * silently takes the wrong branch, and one in the then branch does not compile. One in
 * the test position needs parentheses in any parser, and one nested deeper (a call argument, an
 * operand) is not regrouped.
 */
export function unparenthesisedNestedTernaries(source: string): TernaryHit[] {
  const hits: TernaryHit[] = [];
  walk(parseEs3(source), (n) => {
    if (n.type !== "ConditionalExpression") return;
    for (const [key, branch] of [
      ["consequent", "then"],
      ["alternate", "else"],
    ] as const) {
      const child = n[key] as AstNode & { end: number };
      if (child.type === "ConditionalExpression") {
        hits.push({
          branch,
          line: child.loc.start.line,
          text: source.slice(child.start, child.end),
        });
      }
    }
  });
  return hits;
}

export interface MixedOperatorHit {
  /** The looser operator, and the tighter one in its right operand: "||/&&", "|/&", … */
  operators: string;
  line: number;
  text: string;
}

/**
 * The spec's ranks for the operators that ExtendScript gives one rank. Higher binds
 * tighter.
 */
const FLATTENED_RANK: Record<string, Record<string, number>> = {
  LogicalExpression: { "||": 1, "&&": 2 },
  BinaryExpression: { "|": 1, "^": 2, "&": 3 },
};

/**
 * ExtendScript gives `&&` and `||` one rank, and `&`, `^` and `|` another, and groups them left to
 * right: `a || b && c` runs as `(a || b) && c`. Only a tighter operator in a looser one's
 * right operand, without parentheses, is regrouped.
 */
export function unparenthesisedMixedOperators(source: string): MixedOperatorHit[] {
  const hits: MixedOperatorHit[] = [];
  walk(parseEs3(source), (n) => {
    const ranks = FLATTENED_RANK[n.type];
    if (!ranks) return;
    const child = n.right as AstNode & { end: number; operator?: string };
    const outer = ranks[n.operator as string];
    const inner = child.type === n.type ? ranks[child.operator as string] : undefined;
    if (outer !== undefined && inner !== undefined && inner > outer) {
      hits.push({
        operators: `${n.operator as string}/${child.operator as string}`,
        line: child.loc.start.line,
        text: source.slice(child.start, child.end),
      });
    }
  });
  return hits;
}

export interface DirectiveCommentHit {
  line: number;
  text: string;
}

const DIRECTIVES = /^@(targetengine|include|includepath|target|script)\b/;

/**
 * ExtendScript does not compile a `//` comment whose first non-blank character is `@` (`//
 * @rwaccess …`), unless it is a real directive, `//@name` with no space.
 */
export function unknownDirectiveComments(source: string): DirectiveCommentHit[] {
  const hits: DirectiveCommentHit[] = [];
  parse(source, {
    ecmaVersion: 3,
    sourceType: "script",
    allowReserved: true,
    locations: true,
    onComment: (block, text, _start, _end, loc) => {
      if (!block && /^\s*@/.test(text) && !DIRECTIVES.test(text)) {
        hits.push({ line: loc?.line ?? 0, text: `//${text}` });
      }
    },
  });
  return hits;
}

export interface NonAsciiHit {
  line: number;
  text: string;
}

/** Checks literals only: the text of a comment never reaches a value. */
export function nonAsciiLiterals(source: string): NonAsciiHit[] {
  const hits: NonAsciiHit[] = [];
  for (const tok of tokenizer(source, { ecmaVersion: 3, allowReserved: true, locations: true })) {
    const label = tok.type.label;
    if (label !== "string" && label !== "regexp") continue;
    const raw = source.slice(tok.start, tok.end);
    if (/[^\t\x20-\x7e]/.test(raw)) hits.push({ line: tok.loc?.start.line ?? 0, text: raw });
  }
  return hits;
}
