import { useEffect, useRef } from "react";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, history as editHistory, historyKeymap } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { bracketMatching, indentOnInput } from "@codemirror/language";
import { closeBrackets } from "@codemirror/autocomplete";
import { syntaxColours } from "./syntax";

/**
 * Enter runs, Shift+Enter inserts a newline, and Up/Down walk the history only from the first/last
 * line. No Ctrl-chords: InDesign eats them. No placeholder: the chrome shows
 * state only.
 */

export const editorTheme = EditorView.theme({
  "&": {
    backgroundColor: "transparent",
    fontSize: "var(--console-font-size, 14px)",
    color: "var(--color-syntax-text)",
  },
  ".cm-content": {
    fontFamily: "var(--font-mono)",
    caretColor: "var(--color-accent-500)",
    padding: "0",
    minHeight: "3.2em",
  },
  ".cm-line": { padding: "0" },
  "&.cm-focused": { outline: "none" },
  ".cm-cursor": { borderLeftColor: "var(--color-accent-500)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--color-accent-500) 30%, transparent)",
  },
  // 0 while the console font's ligatures show, or Chromium draws none; otherwise unset.
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.45",
    letterSpacing: "var(--console-letter-spacing)",
  },
  ".cm-matchingBracket": {
    backgroundColor: "color-mix(in srgb, var(--color-accent-500) 20%, transparent)",
    outline: "none",
  },
});

const inputCap = EditorView.theme({ ".cm-scroller": { maxHeight: "9em" } });

export function CodeInput({
  value,
  onChange,
  onRun,
  onHistoryPrev,
  onHistoryNext,
}: {
  value: string;
  onChange: (value: string) => void;
  onRun: () => void;
  onHistoryPrev: () => string | null;
  onHistoryNext: () => string | null;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // In a ref, so the one-time editor setup never calls stale callbacks.
  const cbRef = useRef({ onChange, onRun, onHistoryPrev, onHistoryNext });
  cbRef.current = { onChange, onRun, onHistoryPrev, onHistoryNext };

  useEffect(() => {
    if (!hostRef.current) return;

    const replaceDoc = (view: EditorView, text: string) => {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        selection: { anchor: text.length },
      });
    };

    const consoleKeys = Prec.highest(
      keymap.of([
        {
          key: "Enter",
          run: () => {
            cbRef.current.onRun();
            return true;
          },
        },
        // Shift+Enter falls through to the default newline-and-indent.
        {
          key: "ArrowUp",
          run: (view) => {
            const { head } = view.state.selection.main;
            if (view.state.doc.lineAt(head).number !== 1) return false;
            const prev = cbRef.current.onHistoryPrev();
            if (prev === null) return false;
            replaceDoc(view, prev);
            cbRef.current.onChange(prev);
            return true;
          },
        },
        {
          key: "ArrowDown",
          run: (view) => {
            const { head } = view.state.selection.main;
            if (view.state.doc.lineAt(head).number !== view.state.doc.lines) return false;
            const next = cbRef.current.onHistoryNext();
            if (next === null) return false;
            replaceDoc(view, next);
            cbRef.current.onChange(next);
            return true;
          },
        },
      ]),
    );

    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: "",
        extensions: [
          consoleKeys,
          editHistory(),
          javascript(),
          syntaxColours,
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          EditorView.lineWrapping,
          editorTheme,
          inputCap,
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) cbRef.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Skipped when equal: the editor's own change comes back as `value`.
  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        selection: { anchor: value.length },
      });
    }
  }, [value]);

  return (
    <div
      ref={hostRef}
      style={{ fontSize: "var(--console-font-size, 14px)" }}
      className="console-scale flex-1 min-w-0 bg-widget-background-500 border border-widget-border-500
        rounded-sm px-gui-lg py-gui-md focus-within:border-accent-500 cursor-text"
      onClick={() => viewRef.current?.focus()}
    />
  );
}
