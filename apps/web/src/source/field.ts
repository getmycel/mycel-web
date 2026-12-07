/**
 * The block editor's source fields (math, raw Typst) as small CodeMirror
 * editors, with the engine's highlighting: what `SourceFieldHost` asks for.
 * The node view decides what Enter, Escape and Backspace in an empty field
 * do; this field gives it every key first.
 */
import { history, historyKeymap, defaultKeymap } from "@codemirror/commands";
import { bracketMatching } from "@codemirror/language";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";
import type { SourceField, SourceFieldFactory, SourceFieldSpec } from "@mycel/editor";
import { typstFieldTheme, typstHighlighting } from "./codemirror";

/** An inline field flows in its line of text, as wide as its source (CodeMirror's own styles win over the app's layered CSS). */
const inlineFieldTheme = EditorView.theme({
  // The base theme says `display: flex !important`.
  "&.cm-editor": { display: "inline-flex !important", verticalAlign: "baseline", minInlineSize: "6ch", maxInlineSize: "100%", textAlign: "start" },
});

/** Typst source as highlighted HTML; `math` for an equation's inside. `null` if the engine couldn't. */
export type FieldHighlighter = (source: string, math: boolean) => Promise<string | null>;

/** Tab indents by two spaces in a block's field; Shift+Tab is left to the page, so focus can still leave. */
function indent(view: EditorView): boolean {
  view.dispatch(view.state.replaceSelection("  "), { scrollIntoView: true, userEvent: "input" });
  return true;
}

/** A source field factory that highlights with `highlight`. */
export function codeMirrorFields(highlight: FieldHighlighter): SourceFieldFactory {
  return (spec: SourceFieldSpec): SourceField => {
    const view = new EditorView({
      doc: spec.value,
      extensions: [
        // Before CodeMirror's own keys: Escape, Enter and Backspace may close the field.
        Prec.highest(
          EditorView.domEventHandlers({
            keydown: (event) => {
              if (!spec.onKey(event)) return false;
              event.preventDefault();
              return true;
            },
          }),
        ),
        history(),
        drawSelection(),
        bracketMatching(),
        EditorView.lineWrapping,
        EditorState.tabSize.of(2),
        keymap.of([...(spec.inline ? [] : [{ key: "Tab", run: indent }]), ...defaultKeymap, ...historyKeymap]),
        typstHighlighting((source) => highlight(source, spec.math)),
        typstFieldTheme,
        spec.inline ? inlineFieldTheme : [],
        // Through the facet: CodeMirror rewrites its root's class attribute.
        EditorView.editorAttributes.of({ class: "source-field cm-typst" }),
        EditorView.contentAttributes.of({ "aria-label": spec.label, spellcheck: "false", autocapitalize: "off", autocorrect: "off" }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) spec.onInput();
        }),
        EditorView.domEventHandlers({ blur: () => spec.onBlur() }),
      ],
    });

    return {
      dom: view.dom,
      value: () => view.state.doc.toString(),
      focus() {
        view.focus();
        view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
      },
      // Possibly from inside one of the view's own key handlers (Escape, Enter):
      // let that handler finish before the view goes.
      destroy: () => queueMicrotask(() => view.destroy()),
    };
  };
}
