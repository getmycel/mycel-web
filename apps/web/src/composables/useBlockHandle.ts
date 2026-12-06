/**
 * Where the block handle goes: beside the top-level block holding the
 * cursor, while the document has focus, on touch screens (a long press
 * belongs to the system's text selection there, so the handle is how a
 * finger reaches the editor's menu).
 *
 * `top` is in the document column's own pixels: the column is scaled with
 * CSS `zoom`, and the handle sits inside it.
 */
import { topBlockAt } from "@mycel/editor";
import type { Editor } from "@tiptap/vue-3";
import { onScopeDispose, ref, watch, type Ref } from "vue";

export function useBlockHandle(editor: Ref<Editor | undefined>, column: Ref<HTMLElement | null>, zoom: Ref<number>) {
  const touch = typeof matchMedia === "function" ? matchMedia("(any-pointer: coarse)") : undefined;
  const coarse = ref(touch?.matches ?? false);
  const onTouchChange = (event: MediaQueryListEvent) => (coarse.value = event.matches);
  touch?.addEventListener("change", onTouchChange);
  onScopeDispose(() => touch?.removeEventListener("change", onTouchChange));

  const focused = ref(false);
  const top = ref<number>();

  function place() {
    const ed = editor.value;
    const box = column.value?.getBoundingClientRect();
    if (!ed || !box || !focused.value || !coarse.value) {
      top.value = undefined;
      return;
    }
    const block = topBlockAt(ed.state.doc, ed.state.selection.from);
    const dom = block ? ed.view.nodeDOM(block.from) : null;
    if (!(dom instanceof HTMLElement)) {
      top.value = undefined;
      return;
    }
    // Rects are in window pixels (zoom applied); the column's own pixels are those over the zoom.
    top.value = (dom.getBoundingClientRect().top - box.top) / (zoom.value || 1);
  }

  const onFocus = () => {
    focused.value = true;
    place();
  };
  const onBlur = () => {
    focused.value = false;
    place();
  };
  watch(
    editor,
    (ed, _old, onCleanup) => {
      if (!ed) return;
      ed.on("focus", onFocus);
      ed.on("blur", onBlur);
      ed.on("selectionUpdate", place);
      ed.on("update", place);
      onCleanup(() => {
        ed.off("focus", onFocus);
        ed.off("blur", onBlur);
        ed.off("selectionUpdate", place);
        ed.off("update", place);
      });
    },
    { immediate: true },
  );
  watch([coarse, zoom], place);

  return { top };
}
