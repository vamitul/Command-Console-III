import { RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { tags } from "@lezer/highlight";

type SyntaxNode = ReturnType<typeof syntaxTree>["topNode"];

/**
 * The One Monokai theme, in the syntax colour tokens that index.css tunes per theme.
 *
 * Lezer's tags cover most of One Monokai. It has no tags for three things, so `structureMarks`
 * marks them from the syntax tree:
 * - The object of a member access, such as `app` and `pages` in `app.pages[0]`. A property at the
 *   end of a chain stays plain.
 * - A parameter, where it is declared.
 * - Brackets by nesting depth, and a closer with no opener. `highlight` gives brackets no colour of
 *   its own.
 */

export const highlight = HighlightStyle.define([
  { tag: tags.comment, color: "var(--color-syntax-comment)", fontStyle: "italic" },
  {
    tag: [tags.string, tags.special(tags.string), tags.regexp],
    color: "var(--color-syntax-string)",
  },
  { tag: tags.number, color: "var(--color-syntax-number)" },
  { tag: [tags.bool, tags.null, tags.atom, tags.escape], color: "var(--color-syntax-constant)" },
  {
    tag: [tags.definitionKeyword, tags.function(tags.punctuation)],
    color: "var(--color-syntax-constant)",
  },
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.operatorKeyword,
      tags.moduleKeyword,
      tags.modifier,
      tags.self,
      tags.operator,
    ],
    color: "var(--color-syntax-keyword)",
  },
  // Without this rule the member dot takes the operator colour.
  { tag: tags.derefOperator, color: "var(--color-syntax-text)" },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.function(tags.definition(tags.variableName)),
    ],
    color: "var(--color-syntax-function)",
  },
  { tag: [tags.className, tags.definition(tags.className)], color: "var(--color-syntax-object)" },
]);

const objectMark = Decoration.mark({ class: "cm-syn-object" });
const parameterMark = Decoration.mark({ class: "cm-syn-parameter" });
const bracketMarks = [1, 2, 3].map((n) => Decoration.mark({ class: `cm-syn-bracket-${n}` }));
const strayMark = Decoration.mark({ class: "cm-syn-bracket-stray" });

const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);
const PATTERNS = new Set(["ObjectPattern", "ArrayPattern", "PatternProperty"]);

function objectName(member: SyntaxNode): SyntaxNode | null {
  const object = member.firstChild;
  if (!object) return null;
  if (object.name === "VariableName") return object;
  if (object.name === "MemberExpression") {
    const last = object.lastChild;
    return last?.name === "PropertyName" ? last : null;
  }
  return null;
}

function isParameter(node: SyntaxNode): boolean {
  // `{q}` declares `q`, but `{s: t}` declares `t` and not `s`.
  if (node.name === "PropertyName") {
    const prop = node.parent;
    if (prop?.name !== "PatternProperty" || prop.lastChild?.from !== node.from) return false;
  }
  for (let p = node.parent; p; p = p.parent) {
    if (p.name === "ParamList") return true;
    if (!PATTERNS.has(p.name)) return false;
  }
  return false;
}

interface Mark {
  from: number;
  to: number;
  deco: Decoration;
}

export function structureMarks(view: EditorView): DecorationSet {
  const marks: Mark[] = [];
  let depth = 0;
  syntaxTree(view.state).iterate({
    enter: (ref) => {
      const { name, from, to } = ref;
      if (name === "MemberExpression") {
        const object = objectName(ref.node);
        if (object) marks.push({ from: object.from, to: object.to, deco: objectMark });
      } else if (name === "VariableDefinition" || name === "PropertyName") {
        if (isParameter(ref.node)) marks.push({ from, to, deco: parameterMark });
      } else if (OPENERS.has(name)) {
        marks.push({ from, to, deco: bracketMarks[depth % 3] });
        depth++;
      } else if (CLOSERS.has(name)) {
        if (depth === 0) marks.push({ from, to, deco: strayMark });
        else marks.push({ from, to, deco: bracketMarks[--depth % 3] });
      }
    },
  });
  // The builder needs document order, and the walk can mark an object before an earlier bracket.
  marks.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const m of marks) builder.add(m.from, m.to, m.deco);
  return builder.finish();
}

const structure = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = structureMarks(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || syntaxTree(update.state) !== syntaxTree(update.startState))
        this.decorations = structureMarks(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const structureTheme = EditorView.theme({
  ".cm-syn-object": { color: "var(--color-syntax-object)" },
  ".cm-syn-parameter": { color: "var(--color-syntax-parameter)", fontStyle: "italic" },
  ".cm-syn-bracket-1": { color: "var(--color-syntax-bracket-1)" },
  ".cm-syn-bracket-2": { color: "var(--color-syntax-bracket-2)" },
  ".cm-syn-bracket-3": { color: "var(--color-syntax-bracket-3)" },
  ".cm-syn-bracket-stray": { color: "var(--color-error-500)" },
});

export const syntaxColours: Extension = [syntaxHighlighting(highlight), structure, structureTheme];
