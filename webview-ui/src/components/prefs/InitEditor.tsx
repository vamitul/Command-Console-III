import { useEffect, useRef, type CSSProperties } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import {
  defaultKeymap,
  history as editHistory,
  historyKeymap,
  isolateHistory,
} from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { bracketMatching, indentOnInput } from "@codemirror/language";
import { closeBrackets } from "@codemirror/autocomplete";
import { editorTheme } from "../console/CodeInput";
import { syntaxColours } from "../console/syntax";

/**
 * The font size is fixed, because this is dialog chrome. `fontStyle` carries the draft's
 * console font and ligatures, so a choice shows before OK.
 */

const initTheme = EditorView.theme({
  "&": { height: "100%", fontSize: "13px" },
  ".cm-scroller": { overflow: "auto", lineHeight: "1.45" },
  ".cm-content": { minHeight: "100%", padding: "0.25em 0" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--color-text-700)",
    border: "none",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 0.6em 0 0.4em" },
});

export function InitEditor({
  label,
  title,
  value,
  onChange,
  fontStyle,
}: {
  label: string;
  title: string;
  value: string;
  onChange: (value: string) => void;
  fontStyle?: CSSProperties;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!hostRef.current) return;
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          editHistory(),
          lineNumbers(),
          javascript(),
          syntaxColours,
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          editorTheme,
          initTheme,
          EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true" }),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The editor is created once per mount. The effect below passes later values to it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== value) {
      // Format and Load are each one undo step. Without this, the typing just before would join it.
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        annotations: isolateHistory.of("full"),
      });
    }
  }, [value]);

  return (
    <div
      ref={hostRef}
      title={title}
      data-init-editor
      style={fontStyle}
      className="flex-1 min-h-0 overflow-hidden bg-widget-background-500 border border-widget-border-500
        rounded-sm focus-within:border-accent-500 cursor-text"
      onClick={() => viewRef.current?.focus()}
    />
  );
}
