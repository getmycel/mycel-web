import { onBeforeUnmount, shallowRef, watch, type ShallowRef, type WatchSource } from "vue";

/**
 * Which children of a scrolling `root` are within one viewport of being seen,
 * by their `data-index`. Long previews mount only those, because hundreds of
 * inline SVG pages (one element per glyph) make every layout of the window
 * slow, typing in the editor included.
 *
 * `items` should change whenever the children are re-rendered. They are
 * observed again then. An index stays near while its element is replaced
 * (a page re-rendered after an edit), so a changed page doesn't blank for a
 * frame.
 */
export function useNearViewport(
  root: Readonly<ShallowRef<HTMLElement | null>>,
  selector: string,
  items: WatchSource,
): Readonly<ShallowRef<ReadonlySet<number>>> {
  const near = shallowRef<ReadonlySet<number>>(new Set());
  let observer: IntersectionObserver | undefined;

  function observe() {
    observer?.disconnect();
    const el = root.value;
    if (!el) return;
    observer = new IntersectionObserver(
      (entries) => {
        // A hidden root (the preview pane in editor-only mode) sees nothing;
        // keep what was near so the pages are there when it shows again.
        if (!el.clientHeight) return;
        const next = new Set(near.value);
        for (const entry of entries) {
          // A replaced element's last report says nothing about its index.
          if (!entry.target.isConnected) continue;
          const index = Number((entry.target as HTMLElement).dataset.index);
          if (entry.isIntersecting) next.add(index);
          else next.delete(index);
        }
        near.value = next;
      },
      { root: el, rootMargin: "100% 0px" },
    );
    for (const child of el.querySelectorAll(selector)) observer.observe(child);
  }

  watch([root, items], observe, { flush: "post", immediate: true });
  onBeforeUnmount(() => observer?.disconnect());
  return near;
}
