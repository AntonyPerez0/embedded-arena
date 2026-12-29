import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { HighlightStyle, bracketMatching, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { EditorState, Prec, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, drawSelection, gutter, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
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

class Dot extends GutterMarker {
  override toDOM() {
    return Object.assign(document.createElement("span"), { className: "cm-breakpoint" });
  }
}
const DOT = new Dot();
const setBreaks = StateEffect.define<number[]>();
/** The breakpoints stay with their lines while the text changes. */
const breaks = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, { changes, effects, state }) {
    let next = set.map(changes);
    for (const effect of effects) if (effect.is(setBreaks)) next = RangeSet.of([...effect.value].sort((a, b) => a - b).filter((line) => line <= state.doc.lines).map((line) => DOT.range(state.doc.line(line).from)));
    return next;
  },
});
function breakLines(state: EditorState): number[] {
  const lines = new Set<number>();
  state.field(breaks).between(0, state.doc.length, (from) => void lines.add(state.doc.lineAt(from).number));
  return [...lines];
}
function toggleBreak(view: EditorView, line: number): true {
  const lines = breakLines(view.state);
  view.dispatch({ effects: setBreaks.of(lines.includes(line) ? lines.filter((other) => other !== line) : [...lines, line]) });
  return true;
}
const setHere = StateEffect.define<number | null>();
/** The line where the program stands. */
const here = StateField.define({
  create: () => Decoration.none,
  update(set, { changes, effects, state }) {
    let next = set.map(changes);
    for (const effect of effects) if (effect.is(setHere)) next = effect.value === null || effect.value > state.doc.lines ? Decoration.none : Decoration.set(Decoration.line({ class: "cm-here" }).range(state.doc.line(effect.value).from));
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

type Props = {
  code: string;
  /** The lines with a breakpoint, and the one where the program stands, or null. */
  breakpoints: number[];
  here: number | null;
  onBreakpoints: (lines: number[]) => void;
  diagnostics: Diagnostic[];
  /** Move to this place. A new object moves again. */
  goTo: { line: number; column: number } | null;
  onChange: (code: string) => void;
};

/** The learner's program. Escape and then Tab leaves it with the keyboard. */
export function CodeEditor({ code, breakpoints, here: line, onBreakpoints, diagnostics, goTo, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const latest = useRef({ onChange, onBreakpoints });
  latest.current = { onChange, onBreakpoints };

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: code,
        extensions: [
          breaks, here,
          gutter({
            class: "cm-breaks",
            renderEmptyElements: true,
            markers: (view) => view.state.field(breaks),
            initialSpacer: () => DOT,
            domEventHandlers: { mousedown: (view, block) => toggleBreak(view, view.state.doc.lineAt(block.from).number) },
          }),
          Prec.high(keymap.of([{ key: "F9", run: (view) => toggleBreak(view, view.state.doc.lineAt(view.state.selection.main.head).number) }])),
          lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), indentOnInput(), bracketMatching(), highlightActiveLine(),
          indentUnit.of("    "), cpp(), syntaxHighlighting(highlighting), lintGutter(),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.contentAttributes.of({ "aria-label": "Program", tabindex: "0", "aria-describedby": "editor-help" }),
          EditorView.updateListener.of(({ docChanged, state, startState }) => {
            if (docChanged) latest.current.onChange(state.doc.toString());
            const lines = breakLines(state);
            if (lines.join() !== breakLines(startState).join()) latest.current.onBreakpoints(lines);
          }),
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
    if (breakLines(view.current!.state).join() !== breakpoints.join()) view.current!.dispatch({ effects: setBreaks.of(breakpoints) });
  }, [breakpoints]);

  useEffect(() => {
    const { doc } = view.current!.state;
    const shown = line !== null && line <= doc.lines ? [EditorView.scrollIntoView(doc.line(line).from, { y: "center" })] : [];
    view.current!.dispatch({ effects: [setHere.of(line), ...shown] });
  }, [line]);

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
      <p id="editor-help" className="visually-hidden">F9 sets or removes a breakpoint on the line. Tab indents. To leave the editor with the keyboard, press Escape, then Tab.</p>
    </div>
  );
}
