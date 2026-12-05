import { onBeforeUnmount, type ShallowRef, watch } from "vue";
import type { Editor } from "@tiptap/vue-3";
import { RENDER_PT } from "@mycel/editor";
import type { ToWorker } from "../protocol";

/** Widths are sent in steps of this many points, so a drag doesn't relayout on every pixel. */
const STEP_PT = 10;
/** Wait this long after the last resize before sending. */
const SETTLE_MS = 200;

/**
 * Tell the engine how wide the editor's document column is (points at
 * `RENDER_PT`), so it lays rendered blocks out to fill it with text the
 * size of the editor's. Rounded down to `STEP_PT`, sent when it settles,
 * and not while the editor is hidden (preview mode: width 0).
 */
export function useEditorWidth(editor: ShallowRef<Editor | undefined>, send: (message: ToWorker) => void) {
  let observer: ResizeObserver | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sent = 0;

  function measure(dom: HTMLElement) {
    const style = getComputedStyle(dom);
    const inner = dom.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const width = Math.floor(inner / RENDER_PT / STEP_PT) * STEP_PT;
    if (width <= 0 || width === sent) return;
    sent = width;
    send({ type: "editorWidth", width });
  }

  watch(
    editor,
    (current) => {
      observer?.disconnect();
      const dom = current?.view.dom;
      if (!dom) return;
      observer = new ResizeObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(() => measure(dom), sent ? SETTLE_MS : 0);
      });
      observer.observe(dom);
    },
    { immediate: true },
  );

  onBeforeUnmount(() => {
    observer?.disconnect();
    clearTimeout(timer);
  });
}
