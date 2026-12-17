import type * as Babel from "@babel/standalone";
import { errorMessage } from "../../../types/guards";

export interface TranspileFailure {
  name: string;
  message: string;
  /** 1-based, in the code the user typed. */
  line?: number;
}

export type TranspileResult =
  | {
      ok: true;
      code: string;
      /**
       * The line where Babel's helpers end, 1-based, or 0 without helpers. The user's first
       * statements are on that same line.
       */
      helperEndLine: number;
    }
  | { ok: false; error: TranspileFailure };

let babelModule: Promise<typeof Babel> | null = null;

/**
 * Loaded lazily, because Babel is by far the largest dependency. A failed load is forgotten, so the
 * next command tries again.
 */
function loadBabel(): Promise<typeof Babel> {
  if (babelModule === null) {
    const loading = import("@babel/standalone");
    babelModule = loading;
    loading.catch(() => {
      if (babelModule === loading) babelModule = null;
    });
  }
  return babelModule;
}

export const TRANSPILER_UNAVAILABLE =
  "The ExtendScript transpiler could not be loaded, so the command did not run. Run it again, or click 'Babel on' in the status bar to send the code as it is";

export function preloadTranspiler(): void {
  void loadBabel();
}

interface AstNode {
  type: string;
}
type Conditional = AstNode & Record<(typeof BRANCHES)[number], AstNode>;
interface PluginApi {
  types: { parenthesizedExpression(expression: AstNode): AstNode };
}
interface PluginFile {
  path: { traverse(visitor: { ConditionalExpression(path: { node: Conditional }): void }): void };
}

const BRANCHES = ["test", "consequent", "alternate"] as const;

/**
 * ExtendScript groups `?:` left to right: a bare ternary in another's else branch takes
 * the wrong branch, and one in its then branch does not compile. Babel drops the user's
 * parentheses, and its helpers have bare ternaries too. `post` runs once the helpers are
 * in, so this covers them.
 */
export function parenthesiseNestedTernaries({ types: t }: PluginApi) {
  return {
    name: "cc3-parenthesise-nested-ternaries",
    post(file: PluginFile) {
      file.path.traverse({
        ConditionalExpression({ node }) {
          for (const key of BRANCHES) {
            if (node[key].type === "ConditionalExpression")
              node[key] = t.parenthesizedExpression(node[key]);
          }
        },
      });
    },
  };
}

interface Operation extends AstNode {
  operator: string;
  right: AstNode;
}
interface OperatorFile {
  path: {
    traverse(visitor: {
      LogicalExpression(path: { node: Operation }): void;
      BinaryExpression(path: { node: Operation }): void;
    }): void;
  };
}

/** The standard rank inside each group that ExtendScript flattens. A higher one binds tighter. */
const FLATTENED_RANK: Record<string, Record<string, number>> = {
  LogicalExpression: { "||": 1, "&&": 2 },
  BinaryExpression: { "|": 1, "^": 2, "&": 3 },
};

export function regroupedRightOperand(parent: Operation, child: AstNode): boolean {
  const ranks = FLATTENED_RANK[parent.type];
  if (!ranks || child.type !== parent.type) return false;
  const outer = ranks[parent.operator];
  const inner = ranks[(child as Operation).operator];
  return outer !== undefined && inner !== undefined && inner > outer;
}

/**
 * ExtendScript gives `&&` the rank of `||`, and `&` and `^` the rank of `|`, so `a || b && c` runs
 * as `(a || b) && c`. Babel drops the user's parentheses, and its helpers have the same
 * form. Only the right operand needs them: left to right already groups the left one
 * correctly.
 */
export function parenthesiseMixedOperators({ types: t }: PluginApi) {
  const wrap = ({ node }: { node: Operation }) => {
    if (regroupedRightOperand(node, node.right)) node.right = t.parenthesizedExpression(node.right);
  };
  return {
    name: "cc3-parenthesise-mixed-operators",
    post(file: OperatorFile) {
      file.path.traverse({ LogicalExpression: wrap, BinaryExpression: wrap });
    },
  };
}

export const GROUPING_PLUGINS = [parenthesiseNestedTernaries, parenthesiseMixedOperators];

type BodyNode = AstNode & { _compact?: boolean; loc?: unknown };
interface ProgramFile {
  path: { node: { body: BodyNode[] } };
}

/**
 * -1 when there is none. Babel flags its helpers with `_compact`. Its own declarations among them
 * have no `loc`, so the first statement with one is the user's.
 */
export function lastHelperIndex(body: readonly BodyNode[]): number {
  let last = -1;
  for (let i = 0; i < body.length; i++) {
    if (body[i]._compact === true) last = i;
    else if (body[i].loc) break;
  }
  return last;
}
interface MarkerApi {
  types: { addComment(node: AstNode, type: "trailing", content: string): void };
}

/**
 * Babel puts its helpers at the top, with the user's first statements on their last line. An error
 * thrown in a helper has a line there, not in the user's code, so the engine drops any line up to
 * the helpers' end.
 *
 * This adds a comment with `marker` after the last helper. transpileForExtendScript reads its line
 * and removes it. `found` says whether it was added.
 */
export function markHelperEnd(marker: string, found: { value: boolean }) {
  return ({ types: t }: MarkerApi) => ({
    name: "cc3-mark-helper-end",
    post(file: ProgramFile) {
      const last = lastHelperIndex(file.path.node.body);
      if (last < 0) return;
      const body = file.path.node.body;
      t.addComment(body[last], "trailing", marker);
      found.value = true;
    },
  });
}

/** Babel prefixes its messages with a placeholder file name ("unknown: ..."). */
function cleanMessage(message: string): string {
  return message.replace(/^unknown: /, "");
}

/** Without the plugins, so that tests can compare against the bare preset. */
export const PRESET_OPTIONS = {
  // ie 8 adds the ES3 transforms, such as quoted reserved words, to the ES5 ones.
  presets: [["env", { targets: { ie: "8" } }]],
  // "module" would inject "use strict" and change top-level semantics.
  sourceType: "script" as const,
  // Keeps statements on their input lines, so the engine's error lines match the typed code.
  retainLines: true,
};

export async function transpileForExtendScript(code: string): Promise<TranspileResult> {
  // Must not reject: the entry would stay running and the console's gate shut.
  let babel: typeof Babel;
  try {
    babel = await loadBabel();
  } catch (e) {
    return {
      ok: false,
      error: {
        name: "Error",
        message: `${TRANSPILER_UNAVAILABLE} (${errorMessage(e)})`,
      },
    };
  }
  // A new marker per call, so the user's text cannot contain it.
  const marker = `cc3-helper-end-${Math.random().toString(36).slice(2)}`;
  const found = { value: false };
  try {
    const out = babel.transform(code, {
      ...PRESET_OPTIONS,
      plugins: [...GROUPING_PLUGINS, markHelperEnd(marker, found)],
    });
    const text = out?.code ?? code;
    const comment = `/*${marker}*/`;
    const at = found.value ? text.indexOf(comment) : -1;
    if (at < 0) return { ok: true, code: text, helperEndLine: 0 };
    // Babel prints one space before the comment.
    const start = text[at - 1] === " " ? at - 1 : at;
    return {
      ok: true,
      code: text.slice(0, start) + text.slice(at + comment.length),
      helperEndLine: text.slice(0, at).split("\n").length,
    };
  } catch (e) {
    const err = e as Error & { loc?: { line?: number } };
    return {
      ok: false,
      error: {
        name: err.name === "Error" || !err.name ? "SyntaxError" : err.name,
        message: cleanMessage(err.message),
        line: err.loc?.line,
      },
    };
  }
}
