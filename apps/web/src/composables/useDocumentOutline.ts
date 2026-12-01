/**
 * The open document's headings, kept current as the editor changes, for the
 * front matter's contents list.
 */
import { type OutlineEntry, documentOutline } from "@mycel/editor";
import type { Editor } from "@tiptap/vue-3";
import { type Ref, type ShallowRef, shallowRef, watch } from "vue";

/** Headings deeper than this aren't listed (Typst's own outlines usually stop at 2–3). */
const DEPTH = 3;

export function useDocumentOutline(editor: Ref<Editor | undefined>): ShallowRef<readonly OutlineEntry[]> {
  const outline = shallowRef<readonly OutlineEntry[]>([]);
  /** Same entries as before: keep the old array so the list doesn't re-render. */
  const same = (a: readonly OutlineEntry[], b: readonly OutlineEntry[]) =>
    a.length === b.length &&
    a.every((e, i) => e.level === b[i].level && e.text === b[i].text && e.path.join() === b[i].path.join());

  watch(
    editor,
    (ed, _old, onCleanup) => {
      if (!ed) {
        outline.value = [];
        return;
      }
      const update = () => {
        const next = documentOutline(ed.state.doc, DEPTH);
        if (!same(next, outline.value)) outline.value = next;
      };
      update();
      ed.on("update", update);
      onCleanup(() => ed.off("update", update));
    },
    { immediate: true },
  );
  return outline;
}
