/**
 * A pane's source mode: the shown block document (the page's main.typ or a
 * chapter) edited as Typst text instead of blocks, with the live preview.
 *
 * While it is open the text is the truth. It compiles as typed (so errors and
 * jumps point into it), and after a pause in typing it is parsed and the
 * blocks that changed are replaced, so the page stays a block document that
 * every other view, the store and collaborators keep reading. The text isn't
 * rewritten from the blocks, because serializing normalizes spacing: edits
 * made elsewhere come in as the one stretch of the serialized document they
 * changed.
 */
import type { Editor } from "@tiptap/core";
import type { BlockDoc, Diagnostic } from "@mycel/engine";
import { type ShallowRef, onBeforeUnmount, readonly, shallowRef, watch } from "vue";
import type { RenderInput } from "../protocol";
import type { SourceDiagnostic } from "../components/editor/SourceEditor.vue";
import { type TextEdit, applyBlocks, textEdit } from "../source/sync";

export interface SourceModeOptions {
  /** The block editor of the shown document; source edits land in it. */
  editor: ShallowRef<Editor | undefined>;
  parse(source: string): Promise<BlockDoc | null>;
  serialize(doc: BlockDoc): Promise<string>;
  /** Compile again soon. */
  render(): void;
  /** Changes when the pane shows another document (another page, a chapter, main.typ). */
  shownKey(): unknown;
  /** Say why source mode couldn't open. */
  notify(text: string): void;
}

/** What the source editor component needs from source mode. */
export interface SourceEditorSink {
  applyEdit(edit: TextEdit): void;
  text(): string;
}

/** Parse and update the blocks this long after typing stops. */
const SYNC_DELAY_MS = 500;

export function useSourceMode(options: SourceModeOptions) {
  const open = shallowRef(false);
  /** The text the editor starts from (set on opening); the editor owns it after. */
  const initial = shallowRef("");
  /** Bumped on every opening, so the editor is created afresh for the new text. */
  const generation = shallowRef(0);
  const diagnostics = shallowRef<readonly SourceDiagnostic[]>([]);

  /** The text as the editor has it. */
  let text = "";
  /** The text the newest render compiled (diagnostics' byte offsets point into it). */
  let compiled = "";
  /** Typed text not yet parsed into blocks. */
  let dirty = false;
  /** The blocks serialized as they were after the last sync: what edits elsewhere are compared with. */
  let baseline = "";
  /** `baseline` parsed: the blocks and template as the source expresses them, which typed edits change. */
  let base: BlockDoc | undefined;
  /**
   * Bumped when the pane shows another document. A sync that started before
   * then must not land: its text belongs to the document that was shown.
   */
  let shownGeneration = 0;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  /** Syncs run one at a time. */
  let syncing: Promise<void> = Promise.resolve();
  let sink: SourceEditorSink | undefined;

  const docOf = (editor: Editor) => editor.getJSON() as BlockDoc;

  /** Take the editor's blocks as the point the source is in step with. */
  async function takeBaseline(editor: Editor): Promise<string> {
    const source = await options.serialize(docOf(editor));
    baseline = source;
    base = (await options.parse(source)) ?? undefined;
    return source;
  }

  async function show() {
    const editor = options.editor.value;
    if (!editor) return;
    const shownAt = shownGeneration;
    const source = await takeBaseline(editor);
    if (shownAt !== shownGeneration) return;
    text = source;
    compiled = "";
    dirty = false;
    diagnostics.value = [];
    initial.value = source;
    generation.value++;
    open.value = true;
    options.render();
  }

  /** Open source mode, or close it once the typed text is in the blocks. */
  async function setOpen(on: boolean) {
    if (on === open.value) return;
    if (on) {
      await show();
      return;
    }
    await flush();
    // Text that couldn't become blocks stays where it can still be fixed or copied.
    if (dirty) {
      options.notify("The Typst source couldn't be turned into blocks, so it stays open");
      return;
    }
    open.value = false;
    diagnostics.value = [];
    options.render();
  }

  /** The editor reports typing. */
  function changed(next: string) {
    text = next;
    dirty = true;
    options.render();
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => void flush(), SYNC_DELAY_MS);
  }

  /** Parse the typed text now and put the blocks that changed in the document. */
  function flush(): Promise<void> {
    clearTimeout(syncTimer);
    syncing = syncing.then(async () => {
      const editor = options.editor.value;
      if (!dirty || !editor) return;
      const shownAt = shownGeneration;
      const source = text;
      const doc = await options.parse(source);
      // Unparseable text stays in the editor; the blocks keep the last good version.
      if (!doc || editor.isDestroyed) return;
      if (shownAt !== shownGeneration) return;
      applyBlocks(editor, doc, base);
      await takeBaseline(editor);
      if (text === source) dirty = false;
    });
    return syncing;
  }

  /** The document changed elsewhere (another pane, undo in the block editor, a template option). */
  async function changedElsewhere() {
    const editor = options.editor.value;
    if (!open.value || !editor) return;
    // Our own typing goes in first, so it isn't undone by the edit coming in.
    await flush();
    const before = baseline;
    const next = await takeBaseline(editor);
    if (!sink || next === before) return;
    // Text as the blocks serialized it takes the edit where it was made; text
    // spaced its own way is replaced over the whole stretch that differs.
    const current = sink.text();
    const edit = current === before ? textEdit(before, next) : textEdit(current, next);
    if (edit) sink.applyEdit(edit);
    text = sink.text();
  }

  watch(
    options.editor,
    (editor, _, onCleanup) => {
      if (!editor) return;
      const onUpdate = ({ transaction }: { transaction: { docChanged: boolean; getMeta(key: string): unknown } }) => {
        if (!transaction.docChanged || transaction.getMeta("mycel-source")) return;
        void changedElsewhere();
      };
      editor.on("update", onUpdate);
      onCleanup(() => editor.off("update", onUpdate));
    },
    { immediate: true },
  );

  // Another document in the pane: the source shown follows it. Text typed in
  // the last moment before leaving can't reach the old document any more.
  watch(
    options.shownKey,
    () => {
      shownGeneration++;
      clearTimeout(syncTimer);
      if (!open.value) return;
      if (dirty) options.notify("The last edits to the Typst source weren't kept: the page changed before they were saved");
      dirty = false;
      void show();
    },
    { flush: "sync" },
  );

  onBeforeUnmount(() => {
    clearTimeout(syncTimer);
    void flush();
  });

  /** The render input with the typed text, while source mode is open. */
  function renderInput(input: RenderInput | undefined): RenderInput | undefined {
    if (!input || !open.value) return input;
    compiled = text;
    return { ...input, source: text };
  }

  /** Where byte `offset` of the newest compiled text is in it as a string (UTF-16). */
  function textOffset(offset: number): number {
    const bytes = new TextEncoder().encode(compiled);
    return new TextDecoder().decode(bytes.subarray(0, Math.min(offset, bytes.length))).length;
  }

  /** Show a compile's diagnostics in `file` (the shown document's engine path) on the text. */
  function showDiagnostics(list: readonly Diagnostic[], file: string, settled: boolean) {
    if (!open.value) return;
    // While packages or fonts are still arriving, errors may be transient.
    if (!settled) {
      diagnostics.value = [];
      return;
    }
    diagnostics.value = list.flatMap((d) =>
      d.file === file && d.range
        ? [{ from: textOffset(d.range[0]), to: textOffset(d.range[1]), severity: d.severity, message: d.message }]
        : [],
    );
  }

  return {
    open: readonly(open),
    initial: readonly(initial),
    generation: readonly(generation),
    diagnostics: readonly(diagnostics),
    setOpen,
    changed,
    flush,
    renderInput,
    showDiagnostics,
    textOffset,
    /** The source editor registers itself for edits made elsewhere. */
    connect(next: SourceEditorSink | undefined) {
      sink = next;
    },
  };
}

export type SourceMode = ReturnType<typeof useSourceMode>;
