import { afterEach, describe, expect, it } from "vite-plus/test";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { javascript } from "@codemirror/lang-javascript";
import { ensureSyntaxTree } from "@codemirror/language";
import { structureMarks, syntaxColours } from "./syntax";

// The structural colours: what Lezer's tags cannot tell apart, marked from the tree as
// One Monokai / VS Code colour it.

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

function marks(doc: string): string[] {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: [javascript(), syntaxColours] }),
  });
  ensureSyntaxTree(view.state, doc.length, 5000);
  const out: string[] = [];
  structureMarks(view).between(0, doc.length, (from, to, deco) => {
    out.push(`${doc.slice(from, to)}:${String(deco.spec.class).replace("cm-syn-", "")}`);
  });
  return out;
}

const of = (all: string[], kind: string) =>
  all.filter((m) => m.endsWith(`:${kind}`)).map((m) => m.slice(0, -kind.length - 1));

describe("objects of a member access", () => {
  it("marks every name a chain reads from, not the method it calls", () => {
    expect(of(marks("app.activeDocument.pages.everyItem();"), "object")).toEqual([
      "app",
      "activeDocument",
      "pages",
    ]);
  });

  it("leaves the property at the end of a chain plain", () => {
    expect(of(marks("app.activeDocument;"), "object")).toEqual(["app"]);
  });

  it("counts an index access as reading from the name", () => {
    expect(of(marks("app.activeDocument.pages[0];"), "object")).toEqual([
      "app",
      "activeDocument",
      "pages",
    ]);
  });

  it("does not mark a member inside the brackets, a call result, or a lone name", () => {
    expect(of(marks("x[a.b];"), "object")).toEqual(["x", "a"]);
    expect(of(marks("a.b().c;"), "object")).toEqual(["a"]);
    expect(of(marks("a; this.x.y;"), "object")).toEqual(["x"]);
  });
});

describe("parameters", () => {
  it("marks each declared parameter, through destructuring", () => {
    expect(of(marks("function f(p, {q}, [r], {s: t}) { return p; }"), "parameter")).toEqual([
      "p",
      "q",
      "r",
      "t",
    ]);
    expect(of(marks("(s) => 1; t => 2;"), "parameter")).toEqual(["s", "t"]);
  });

  it("does not mark a declared variable or the function's own name", () => {
    expect(of(marks("function f() { let v = 1; }"), "parameter")).toEqual([]);
  });
});

describe("brackets by depth", () => {
  it("colours nested brackets of any kind in VS Code's three-colour cycle", () => {
    expect(marks("f([{}]);")).toEqual([
      "(:bracket-1",
      "[:bracket-2",
      "{:bracket-3",
      "}:bracket-3",
      "]:bracket-2",
      "):bracket-1",
    ]);
    expect(of(marks("a(b(c(d())));"), "bracket-1")).toEqual(["(", "(", ")", ")"]);
  });

  it("flags a closer with no opener, and ignores brackets inside strings and comments", () => {
    expect(marks("x);")).toEqual(["):bracket-stray"]);
    expect(marks('"(" // [')).toEqual([]);
  });
});
