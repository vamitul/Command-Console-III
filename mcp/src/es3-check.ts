import { parse, type Node, type Options } from "acorn";
import { ancestor } from "acorn-walk";

/**
 * Finds the modern JavaScript that fails or goes silently wrong in ExtendScript as CC3 runs it,
 * with the panel's Babel step on or off. It is advice: the panel runs the code
 * all the same. It knows syntax and a list of globals, but not the types of values.
 */

/** "fails" is a SyntaxError or a throw. "wrong" runs with no error and gives the wrong result. */
export type ProblemKind = "fails" | "wrong";

export interface Problem {
  line: number;
  column: number;
  kind: ProblemKind;
  message: string;
}

export interface CheckResult {
  babel: boolean;
  problems: Problem[];
}

/** Preprocessor lines, which ExtendScript reads and Babel cannot parse. */
const DIRECTIVE = /^[ \t]*#(?:target|targetengine|include|includepath|script|strict|engine)\b.*$/gm;

/** Globals that ExtendScript lacks and that neither Babel nor CC3's polyfills supply. */
const MISSING_GLOBALS = new Set([
  "Promise",
  "Symbol",
  "Proxy",
  "Reflect",
  "BigInt",
  "ArrayBuffer",
  "SharedArrayBuffer",
  "DataView",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "setTimeout",
  "setInterval",
  "clearTimeout",
  "clearInterval",
  "setImmediate",
  "queueMicrotask",
  "globalThis",
  "require",
  "fetch",
  "structuredClone",
]);

/** The words that ExtendScript refuses as an unquoted key in an object literal. */
const RESERVED = new Set(
  (
    "break case catch class const continue debugger default delete do else enum export extends " +
    "false finally for function if import in instanceof new null return super switch this throw " +
    "true try typeof var void while with"
  ).split(" "),
);

const NO_PROMISE =
  'ExtendScript has no Promise (Babel\'s rewrite throws "Promise does not have a constructor"); write it synchronously';

type Loc = { line: number; column: number };
/** One loose type for all of acorn's nodes, which saves a cast in every visitor. */
type AnyNode = { type: string; loc?: { start: Loc } | null; [field: string]: unknown };
type Visitors = Record<string, (n: AnyNode, state: unknown, ancestors: AnyNode[]) => void>;
const walk = (ast: Node, visitors: Visitors) =>
  ancestor(ast, visitors as unknown as Parameters<typeof ancestor>[1]);

export function checkExtendScript(code: string, opts: { babel: boolean }): CheckResult {
  const { babel } = opts;
  const problems: Problem[] = [];
  const add = (at: Loc, kind: ProblemKind, message: string) =>
    problems.push({ line: at.line, column: at.column + 1, kind, message });

  // Directives are blanked with spaces for the parse, so positions hold. With Babel on they are
  // reported, except inside a comment, and only the parse tells where the comments are.
  const directives: { offset: number; line: string }[] = [];
  const source = code.replace(DIRECTIVE, (line, offset: number) => {
    directives.push({ offset, line });
    return " ".repeat(line.length);
  });
  const comments: [number, number][] = [];
  const reportDirectives = () => {
    if (!babel) return;
    for (const { offset, line } of directives) {
      if (comments.some(([start, end]) => offset >= start && offset < end)) continue;
      add(
        {
          line: code.slice(0, offset).split("\n").length,
          column: line.length - line.trimStart().length,
        },
        "fails",
        `\`${line.trim().split(/\s/)[0]}\`: the panel's Babel step cannot parse a preprocessor line (SyntaxError); leave it out, the code already runs in InDesign`,
      );
    }
  };

  const parseOptions: Options = {
    ecmaVersion: "latest",
    sourceType: "script",
    locations: true,
    preserveParens: true,
    // Allowed here so that it gets its own message below, not a bare SyntaxError.
    allowAwaitOutsideFunction: true,
    onComment: (_block, _text, start, end) => comments.push([start, end]),
  };
  let ast: Node;
  try {
    ast = parse(source, parseOptions);
  } catch (e) {
    reportDirectives();
    const err = e as SyntaxError & { loc?: Loc };
    const message = err.message.replace(/ \(\d+:\d+\)$/, "");
    add(
      err.loc ?? { line: 1, column: 0 },
      "fails",
      babel
        ? `SyntaxError: ${message}`
        : `SyntaxError in standard JavaScript: ${message} (ExtendScript-only syntax, such as an E4X XML literal, may still run with the Babel step off)`,
    );
    return { babel, problems: sortProblems(problems) };
  }

  const at = (n: AnyNode): Loc => n.loc?.start ?? { line: 1, column: 0 };
  /** For syntax that ES3 lacks. Babel rewrites it, so it fails only with the Babel step off. */
  const es3 = (n: AnyNode, what: string) => {
    if (!babel)
      add(
        at(n),
        "fails",
        `${what}: not ES3, and the Babel step is off; ExtendScript cannot parse it`,
      );
  };

  reportDirectives();

  // Scopes are ignored: a name declared anywhere counts as declared in the whole file.
  const declared = new Set<string>();
  const PATTERN = new Set([
    "ObjectPattern",
    "ArrayPattern",
    "Property",
    "RestElement",
    "AssignmentPattern",
  ]);
  const BINDS = new Set([
    "VariableDeclarator",
    "FunctionDeclaration",
    "FunctionExpression",
    "ArrowFunctionExpression",
    "ClassDeclaration",
    "ClassExpression",
    "CatchClause",
  ]);
  walk(ast, {
    VariablePattern(n, _s, anc) {
      for (let i = anc.length - 2; i >= 0; i--) {
        const a = anc[i]!;
        if (PATTERN.has(a.type)) continue;
        if (BINDS.has(a.type)) declared.add(n.name as string);
        return;
      }
    },
  });

  walk(ast, {
    VariableDeclaration(n) {
      if (n.kind === "let") es3(n, "`let`");
    },
    ArrowFunctionExpression(n) {
      if (!babel)
        add(
          at(n),
          "wrong",
          'arrow function: the Babel step is off, and ExtendScript misreads it (calling it throws "> does not have a value"); write function () {}',
        );
    },
    TemplateLiteral(n, _s, anc) {
      if (anc.at(-2)?.type !== "TaggedTemplateExpression") es3(n, "template literal");
    },
    TaggedTemplateExpression(n) {
      es3(n, "tagged template");
    },
    Class(n) {
      es3(n, "class");
    },
    MethodDefinition(n) {
      const m = n as AnyNode;
      if (m.kind === "get" || m.kind === "set")
        add(
          at(n),
          "fails",
          `class ${m.kind}ter: ExtendScript has no accessors; the class throws "accessor properties are not supported" (use a method)`,
        );
    },
    Property(n, _s, anc) {
      const p = n as AnyNode;
      if (anc.at(-2)?.type !== "ObjectExpression") return;
      if (p.kind === "get" || p.kind === "set") {
        add(
          at(n),
          "fails",
          `object ${p.kind}ter: ExtendScript cannot parse it, with or without the Babel step (use a method or a plain value)`,
        );
        return;
      }
      if (p.shorthand) es3(n, "shorthand property");
      else if (p.method) es3(n, "method shorthand");
      else if (p.computed) es3(n, "computed property key");
      else {
        const key = p.key as AnyNode;
        if (key.type === "Identifier" && RESERVED.has(key.name as string))
          es3(n, `reserved word \`${key.name as string}\` as a key (quote it)`);
      }
    },
    SpreadElement(n) {
      es3(n, "spread `...`");
    },
    RestElement(n) {
      es3(n, "rest `...`");
    },
    ObjectPattern(n) {
      es3(n, "destructuring");
    },
    ArrayPattern(n) {
      es3(n, "destructuring");
    },
    AssignmentPattern(n) {
      es3(n, "default parameter value");
    },
    ForOfStatement(n) {
      es3(n, "`for…of`");
    },
    Function(n) {
      const f = n as AnyNode;
      if (f.async) add(at(n), "fails", `async function: ${NO_PROMISE}`);
      else if (f.generator) es3(n, "generator function");
    },
    AwaitExpression(n, _s, anc) {
      // An async function is itself reported, so an await inside one is not.
      if (!anc.some((a) => (a as AnyNode).async === true))
        add(at(n), "fails", `top-level await: ${NO_PROMISE} (top-level await is UXP's)`);
    },
    ChainExpression(n) {
      es3(n, "optional chaining `?.`");
    },
    LogicalExpression(n) {
      const l = n as AnyNode;
      if (l.operator === "??") es3(n, "`??`");
      groupings(l);
    },
    BinaryExpression(n) {
      const b = n as AnyNode;
      if (b.operator === "**") es3(n, "`**`");
      groupings(b);
    },
    AssignmentExpression(n) {
      const op = n.operator as string;
      if (op === "**=" || op === "??=" || op === "||=" || op === "&&=") es3(n, `\`${op}\``);
    },
    CatchClause(n) {
      if (n.param === null) es3(n, "`catch` without a binding");
    },
    ConditionalExpression(n) {
      if (babel) return; // the Babel step parenthesises every nested ternary
      const c = n as AnyNode;
      if ((c.consequent as AnyNode).type === "ConditionalExpression")
        add(
          at(c.consequent as AnyNode),
          "fails",
          "a ternary in a ternary's then branch, unparenthesised: ExtendScript does not compile it; parenthesise it",
        );
      if ((c.alternate as AnyNode).type === "ConditionalExpression")
        add(
          at(c.alternate as AnyNode),
          "wrong",
          "a ternary in a ternary's else branch, unparenthesised: ExtendScript groups `?:` left to right and takes the wrong branch; parenthesise it",
        );
    },
    MetaProperty(n) {
      add(at(n), "fails", "`new.target` / `import.meta`: not in ExtendScript");
    },
    ImportExpression(n) {
      add(at(n), "fails", "`import()`: ExtendScript has no modules");
    },
    Literal(n) {
      const lit = n as AnyNode;
      if (typeof lit.bigint === "string") {
        add(at(n), "fails", "BigInt literal: ExtendScript has no BigInt");
        return;
      }
      const regex = lit.regex as { pattern: string; flags: string } | undefined;
      if (regex) {
        regexProblems(n, regex.pattern, regex.flags);
        return;
      }
      if (typeof lit.value === "number" && !babel && /_|^0[bBoO]/.test(lit.raw as string))
        es3(n, `numeric literal \`${lit.raw as string}\``);
      // A \u{ whose backslash is not itself escaped.
      if (
        typeof lit.value === "string" &&
        !babel &&
        /(?:^|[^\\])(?:\\\\)*\\u\{/.test(lit.raw as string)
      )
        add(
          at(n),
          "wrong",
          "`\\u{…}` escape: the Babel step is off, and ExtendScript reads it as the letters `u{…}`; write a \\uXXXX pair",
        );
    },
    NewExpression(n) {
      regexConstructor(n);
    },
    CallExpression(n) {
      regexConstructor(n);
    },
    Identifier(n, _s, anc) {
      const name = n.name as string;
      if (!MISSING_GLOBALS.has(name) || declared.has(name)) return;
      let i = anc.length - 2;
      while (anc[i]?.type === "ParenthesizedExpression") i--;
      const parent = anc[i];
      // `typeof Promise`, with or without parentheses, is a safe test for whether it exists.
      if (parent?.type === "UnaryExpression" && parent.operator === "typeof") return;
      add(
        at(n),
        "fails",
        `\`${name}\`: not defined in ExtendScript, and CC3's polyfills do not supply it`,
      );
    },
  });

  /** ExtendScript groups these operators left to right, whatever their precedence. */
  function groupings(parent: AnyNode): void {
    if (babel) return;
    const right = parent.right as AnyNode;
    if (right.type !== parent.type) return;
    const ranks: Record<string, number> =
      parent.type === "LogicalExpression" ? { "||": 1, "&&": 2 } : { "|": 1, "^": 2, "&": 3 };
    const outer = ranks[parent.operator as string];
    const inner = ranks[right.operator as string];
    if (outer !== undefined && inner !== undefined && inner > outer)
      add(
        at(right),
        "wrong",
        `\`${parent.operator as string}\` with an unparenthesised \`${right.operator as string}\` on its right: ExtendScript groups them left to right, so the value changes; parenthesise the right side`,
      );
  }

  function regexConstructor(n: AnyNode): void {
    const callee = n.callee as AnyNode;
    if (callee.type !== "Identifier" || callee.name !== "RegExp") return;
    const [pattern, flags] = n.arguments as AnyNode[];
    if (pattern?.type !== "Literal" || typeof pattern.value !== "string") return;
    const f = flags?.type === "Literal" && typeof flags.value === "string" ? flags.value : "";
    // Babel does not rewrite strings, so these flags reach ExtendScript as written.
    regexProblems(n, pattern.value, f, true);
  }

  function regexProblems(n: AnyNode, pattern: string, flags: string, constructed = false): void {
    // Escapes and character classes go first, because `\(?<=` and `[(?<=)]` are not lookbehind.
    const bare = pattern.replace(/\\[\s\S]/g, "").replace(/\[[^\]]*\]/g, "");
    if (/\(\?<[=!]/.test(bare))
      add(
        at(n),
        "wrong",
        "lookbehind `(?<=…)` / `(?<!…)`: ExtendScript's RegExp never matches it, with no error, Babel step or not; match more and use a group",
      );
    if (/\(\?<[A-Za-z_$]/.test(bare) || /(?:^|[^\\])(?:\\\\)*\\k</.test(pattern))
      add(
        at(n),
        babel && !constructed ? "fails" : "wrong",
        babel && !constructed
          ? 'named group: Babel\'s rewrite needs Symbol, which ExtendScript lacks ("Symbol is undefined"); use a numbered group'
          : "named group: ExtendScript's RegExp never matches it, with no error; use a numbered group",
      );
    // In a literal, Babel rewrites `s` and drops `u`, but leaves `y`.
    const rewritten = babel && !constructed ? "su" : "";
    for (const flag of flags)
      if ("gim".includes(flag) || rewritten.includes(flag)) continue;
      else
        add(
          at(n),
          "fails",
          `regular expression flag \`${flag}\`: ExtendScript's RegExp has only g, i and m (SyntaxError)`,
        );
  }

  return { babel, problems: sortProblems(dedupe(problems)) };
}

function dedupe(problems: Problem[]): Problem[] {
  const seen = new Set<string>();
  return problems.filter((p) => {
    const key = `${p.line}:${p.column}:${p.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const sortProblems = (problems: Problem[]) =>
  problems.sort((a, b) => a.line - b.line || a.column - b.column);

export function checkText(result: CheckResult): string {
  const step = result.babel ? "the panel's Babel step on" : "the panel's Babel step off";
  if (result.problems.length === 0)
    return `ExtendScript pre-check (${step}): nothing found. It reads syntax and globals only; run the code to be sure.`;
  const lines = result.problems.map(
    (p) => `line ${p.line}:${p.column}  ${p.kind === "fails" ? "fails" : "wrong"}  ${p.message}`,
  );
  const n = result.problems.length;
  return [
    `ExtendScript pre-check (${step}): ${n} problem${n === 1 ? "" : "s"}. "fails" throws or does not compile; "wrong" runs with no error and gives the wrong result.`,
    ...lines,
  ].join("\n");
}
