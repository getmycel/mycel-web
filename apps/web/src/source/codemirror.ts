/**
 * CodeMirror pieces for Typst source: highlighting from the engine's parser
 * (asynchronous: the engine runs in a worker or natively, so ranges arrive a
 * moment after typing and are mapped through edits until they do), and the
 * editor's look in the app's colours.
 */
import { type Extension, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { type HighlightRange, highlightRanges } from "./highlight";

/** Typst source as highlighted HTML (`typst_syntax::highlight_html`); `null` if the engine couldn't. */
export type Highlighter = (source: string) => Promise<string | null>;

const setHighlights = StateEffect.define<DecorationSet>();

const highlights = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setHighlights)) return effect.value;
    return tr.docChanged ? value.map(tr.changes) : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const marks = new Map<string, Decoration>();
function mark(classes: string): Decoration {
  let decoration = marks.get(classes);
  if (!decoration) marks.set(classes, (decoration = Decoration.mark({ class: classes })));
  return decoration;
}

function decorations(ranges: readonly HighlightRange[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const range of ranges) builder.add(range.from, range.to, mark(range.classes));
  return builder.finish();
}

/** Wait this long after typing before asking the engine again. */
const HIGHLIGHT_DELAY_MS = 60;

/** Highlight with `highlight`, again after each pause in typing. */
export function typstHighlighting(highlight: Highlighter): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined;
      /** Answers to older requests are dropped. */
      ticket = 0;
      constructor(readonly view: EditorView) {
        this.schedule(0);
      }
      update(update: ViewUpdate) {
        if (update.docChanged) this.schedule(HIGHLIGHT_DELAY_MS);
      }
      schedule(delay: number) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.run(), delay);
      }
      async run() {
        const ticket = ++this.ticket;
        const source = this.view.state.doc.toString();
        const html = await highlight(source).catch(() => null);
        // Typing went on meanwhile: a newer request is coming.
        if (ticket !== this.ticket || html === null) return;
        const ranges = highlightRanges(html);
        if (!ranges || this.view.state.doc.toString() !== source) return;
        this.view.dispatch({ effects: setHighlights.of(decorations(ranges)) });
      }
      destroy() {
        clearTimeout(this.timer);
        this.ticket++;
      }
    },
  );
  return [highlights, plugin];
}

/** Caret and selection in the app's colours, for every Typst editor. */
const caretAndSelection = {
  "&.cm-focused": { outline: "none" },
  "&.cm-focused .cm-cursor": { borderLeftColor: "var(--text)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--accent) 25%, transparent)",
  },
};

/** The page's source editor: the whole pane, in the app's colours, with gutters. */
export const typstTheme = EditorView.theme({
  ...caretAndSelection,
  "&": { height: "100%", color: "var(--text)", backgroundColor: "var(--bg)" },
  ".cm-scroller": { fontFamily: "ui-monospace, monospace", fontSize: "0.9rem", lineHeight: "1.5" },
  ".cm-content": { padding: "0.75rem 0", caretColor: "var(--text)" },
  ".cm-line": { padding: "0 1rem" },
  ".cm-gutters": { backgroundColor: "var(--surface)", color: "var(--muted, #888)", borderRight: "1px solid var(--border)" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--accent) 6%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)" },
  ".cm-panels": { backgroundColor: "var(--surface)", color: "var(--text)" },
});

/**
 * A block editor's source field: as tall as its text up to about twenty
 * lines, then it scrolls; framed in the accent colour while open.
 */
export const typstFieldTheme = EditorView.theme({
  ...caretAndSelection,
  "&": {
    color: "var(--text)",
    backgroundColor: "var(--surface)",
    border: "1px solid var(--accent)",
    borderRadius: "4px",
    fontSize: "0.95em",
  },
  ".cm-scroller": { fontFamily: "ui-monospace, monospace", lineHeight: "1.4", maxBlockSize: "28em" },
  ".cm-content": { padding: "0.2em 0", caretColor: "var(--text)" },
  ".cm-line": { padding: "0 0.4em" },
});
