<script setup lang="ts">
/**
 * The page's Typst source in a code editor (CodeMirror): line numbers,
 * highlighting from the engine's parser, search, undo of its own, and the
 * last compile's errors underlined. The text it starts from is `initial`;
 * from then on the editor owns it and reports every change, and edits made
 * elsewhere (another pane on the same page) come in through `applyEdit`.
 */
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching } from "@codemirror/language";
import { type Diagnostic as LintDiagnostic, lintGutter, setDiagnostics } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Annotation, EditorState, Transaction } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue";
import { type Highlighter, typstHighlighting, typstTheme } from "../../source/codemirror";
import type { TextEdit } from "../../source/sync";

/** An error or warning at a stretch of the text (UTF-16 offsets). */
export interface SourceDiagnostic {
  from: number;
  to: number;
  severity: "error" | "warning";
  message: string;
}

const props = defineProps<{
  initial: string;
  highlight: Highlighter;
  diagnostics: readonly SourceDiagnostic[];
  /** The accessible name of the text box. */
  label: string;
}>();
const emit = defineEmits<{
  change: [text: string];
  /** Focus left the editor (a moment to save the typed text). */
  blur: [];
}>();

const host = useTemplateRef<HTMLElement>("host");
let view: EditorView | undefined;
/** Marks edits that came from outside, so they aren't reported back as typing. */
const remoteEdit = Annotation.define<boolean>();

onMounted(() => {
  view = new EditorView({
    parent: host.value!,
    state: EditorState.create({
      doc: props.initial,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        bracketMatching(),
        highlightSelectionMatches(),
        lintGutter(),
        EditorView.lineWrapping,
        EditorState.tabSize.of(2),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        typstHighlighting(props.highlight),
        typstTheme,
        EditorView.contentAttributes.of({ "aria-label": props.label, spellcheck: "false", autocapitalize: "off" }),
        EditorView.domEventHandlers({ blur: () => void emit("blur") }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          if (update.transactions.every((tr) => tr.annotation(remoteEdit))) return;
          emit("change", update.state.doc.toString());
        }),
      ],
    }),
  });
  showDiagnostics(props.diagnostics);
});

onBeforeUnmount(() => view?.destroy());

function showDiagnostics(list: readonly SourceDiagnostic[]) {
  if (!view) return;
  const length = view.state.doc.length;
  const items: LintDiagnostic[] = list.map((d) => {
    const from = Math.min(d.from, length);
    return { from, to: Math.min(Math.max(d.to, from), length), severity: d.severity, message: d.message };
  });
  view.dispatch(setDiagnostics(view.state, items));
}
watch(() => props.diagnostics, showDiagnostics);

/** Apply an edit made elsewhere; the caret and selection move with it. */
function applyEdit(edit: TextEdit) {
  view?.dispatch({ changes: edit, annotations: [remoteEdit.of(true), Transaction.addToHistory.of(false)] });
}

/** The text as it is now. */
function text(): string {
  return view?.state.doc.toString() ?? props.initial;
}

function focus() {
  view?.focus();
}

/** Put the caret at `offset` and scroll it into view. */
function select(offset: number) {
  if (!view) return;
  const at = Math.min(offset, view.state.doc.length);
  view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
  view.focus();
}

defineExpose({ applyEdit, text, focus, select });
</script>


<template>
  <div ref="host" class="source-editor-cm cm-typst h-full min-h-0 overflow-hidden" />
</template>
