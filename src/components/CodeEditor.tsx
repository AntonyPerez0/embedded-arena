import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { HighlightStyle, bracketMatching, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import type { Diagnostic } from "../toolchain/messages.ts";

const highlighting = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.controlKeyword], color: "var(--tk-kw)" },
  { tag: [tags.typeName, tags.standard(tags.name)], color: "var(--tk-type)" },
  { tag: [tags.string, tags.character], color: "var(--tk-str)" },
  { tag: [tags.number, tags.bool], color: "var(--tk-num)" },
  { tag: tags.comment, color: "var(--tk-com)", fontStyle: "italic" },
  { tag: [tags.processingInstruction, tags.meta], color: "var(--tk-pre)" },
  { tag: [tags.function(tags.variableName), tags.function(tags.definition(tags.variableName))], color: "var(--tk-fn)" },
]);

type Props = {
  code: string;
  diagnostics: Diagnostic[];
  /** Move to this place. A new object moves again. */
  goTo: { line: number; column: number } | null;
  onChange: (code: string) => void;
};

/** The learner's program. Escape and then Tab leaves it with the keyboard. */
export function CodeEditor({ code, diagnostics, goTo, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const latest = useRef(onChange);
  latest.current = onChange;

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: code,
        extensions: [
          lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), indentOnInput(), bracketMatching(), highlightActiveLine(),
          indentUnit.of("    "), cpp(), syntaxHighlighting(highlighting), lintGutter(),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.contentAttributes.of({ "aria-label": "Program", tabindex: "0", "aria-describedby": "editor-help" }),
          EditorView.updateListener.of((update) => update.docChanged && latest.current(update.state.doc.toString())),
        ],
      }),
    });
    view.current = editor;
    // Line heights change when the page's own font arrives.
    void document.fonts.ready.then(() => editor.requestMeasure());
    return () => editor.destroy();
    // The editor owns the text from here on; the page only replaces it below.
  }, []);

  useEffect(() => {
    const { state } = view.current!;
    if (state.doc.toString() !== code) view.current!.dispatch({ changes: { from: 0, to: state.doc.length, insert: code } });
  }, [code]);

  useEffect(() => {
    const { state } = view.current!;
    view.current!.dispatch(setDiagnostics(state, diagnostics.map(({ line, column, severity, message }) => {
      const at = state.doc.line(Math.min(line, state.doc.lines));
      const from = Math.min(at.from + column - 1, at.to);
      const word = /^\w+/.exec(state.doc.sliceString(from, at.to))?.[0].length ?? 1;
      return { from, to: Math.min(from + word, at.to), severity, message };
    })));
  }, [diagnostics]);

  useEffect(() => {
    if (!goTo) return;
    const { state } = view.current!;
    const line = state.doc.line(Math.min(goTo.line, state.doc.lines));
    view.current!.dispatch({ selection: { anchor: Math.min(line.from + goTo.column - 1, line.to) }, scrollIntoView: true });
    view.current!.focus();
  }, [goTo]);

  return (
    <div className="editor bench-editor">
      <div ref={host} />
      <p id="editor-help" className="visually-hidden">Tab indents. To leave the editor with the keyboard, press Escape, then Tab.</p>
    </div>
  );
}
