/**
 * Scroll-spy for the contents panel: which heading the reader is at. That is
 * the last heading that has reached the middle of the scroll area (the line
 * a heading lands on when the panel scrolls it into view); the first at the
 * very top; and at the very bottom the last heading on screen, since the
 * final ones can't reach the line. A heading chosen in the panel stays the
 * current one until the reader scrolls on their own.
 */
import { type OutlineEntry, posAtPath } from "@mycel/editor";
import type { Editor } from "@tiptap/vue-3";
import { type Ref, type ShallowRef, computed, onScopeDispose, shallowRef, watch } from "vue";

/** The key a contents entry is known by. */
export const entryKey = (entry: Pick<OutlineEntry, "path">) => entry.path.join(".");

export interface HeadingSpy {
  /** The key (`entryKey`) of the heading the reader is at. */
  active: Readonly<ShallowRef<string | null>>;
  /** Make `key` the current heading until the reader scrolls themselves. */
  pin(key: string): void;
}

export function useHeadingSpy(options: {
  /** The element that scrolls the document. */
  scroller: Readonly<ShallowRef<HTMLElement | null>>;
  editor: Readonly<Ref<Editor | undefined>>;
  entries: Readonly<Ref<readonly Pick<OutlineEntry, "path">[]>>;
}): HeadingSpy {
  const seen = shallowRef<string | null>(null);
  const pinned = shallowRef<string | null>(null);
  const active = computed(() =>
    pinned.value !== null && options.entries.value.some((entry) => entryKey(entry) === pinned.value)
      ? pinned.value
      : seen.value,
  );
  let frame = 0;

  function compute() {
    const root = options.scroller.value;
    const editor = options.editor.value;
    const entries = options.entries.value;
    if (!root || !editor || !entries.length) {
      seen.value = null;
      return;
    }
    const bounds = root.getBoundingClientRect();
    const line = bounds.top + root.clientHeight / 2;
    const atEnd = root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
    let current = entries[0];
    // At the very top you're at the first heading, wherever the rest lies.
    for (const entry of root.scrollTop === 0 ? [] : entries) {
      const pos = posAtPath(editor.state.doc, entry.path);
      const dom = pos === undefined ? null : editor.view.nodeDOM(pos);
      if (!(dom instanceof HTMLElement)) continue;
      const top = dom.getBoundingClientRect().top;
      if (top > (atEnd ? bounds.bottom : line)) break;
      current = entry;
    }
    seen.value = entryKey(current);
  }

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      compute();
    });
  }

  watch(
    [options.scroller, options.editor],
    ([root, editor], _old, onCleanup) => {
      if (!root) return;
      const unpin = (event: Event) => {
        // A press on the scroller itself is its scrollbar.
        if (event.type !== "pointerdown" || event.target === root) pinned.value = null;
      };
      const unpinOn = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
      root.addEventListener("scroll", schedule, { passive: true });
      for (const type of unpinOn) root.addEventListener(type, unpin, { passive: true });
      // Zoom, window size and edits move headings without scrolling.
      const observer = new ResizeObserver(schedule);
      for (const child of root.children) observer.observe(child);
      observer.observe(root);
      editor?.on("update", schedule);
      schedule();
      onCleanup(() => {
        root.removeEventListener("scroll", schedule);
        for (const type of unpinOn) root.removeEventListener(type, unpin);
        observer.disconnect();
        editor?.off("update", schedule);
      });
    },
    { immediate: true, flush: "post" },
  );
  watch(options.entries, schedule);

  onScopeDispose(() => cancelAnimationFrame(frame));
  return {
    active,
    pin: (key) => {
      pinned.value = key;
    },
  };
}
