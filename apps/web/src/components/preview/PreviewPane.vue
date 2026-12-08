<script setup lang="ts">
/**
 * Generated preview pages, diagnostics, zoom (its controls are in the pane's
 * preview strip) and the mapping between clicks and points.
 */
import type { LocatedDiagnostic, PagePoint } from "@mycel/engine";
import { computed, onBeforeUnmount, shallowRef, useTemplateRef, watch } from "vue";
import type { PreviewPage } from "../../composables/useEngineClient";
import { PX_PER_PT, usePreviewZoom } from "../../composables/usePreviewZoom";
import { useNearViewport } from "../../composables/useNearViewport";

const props = defineProps<{
  pages: readonly PreviewPage[];
  /** Errors of the last compile; `path` is the block an error points at, if any. */
  errors: readonly LocatedDiagnostic[];
  visible: boolean;
}>();
const emit = defineEmits<{
  jump: [page: number, x: number, y: number];
  reveal: [path: number[]];
}>();

const pane = useTemplateRef<HTMLElement>("pane");
const zoom = usePreviewZoom(pane);

/** A page's size in points, from its SVG's `viewBox`. */
function pageSize(svg: string): { width: number; height: number } {
  const match = /viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/.exec(svg.slice(0, 400));
  return { width: Number(match?.[1] ?? 595), height: Number(match?.[2] ?? 842) };
}

/**
 * Pages with a stable DOM key: the content key, numbered when identical pages
 * repeat. Unchanged pages keep their element, so only changed ones are parsed
 * and laid out again.
 */
const shown = computed(() => {
  const seen = new Map<string, number>();
  return props.pages.map((page) => {
    const n = seen.get(page.key) ?? 0;
    seen.set(page.key, n + 1);
    return { ...page, id: `${page.key}:${n}`, size: pageSize(page.svg) };
  });
});

// A remembered zoom too wide for this pane fits it, once there's a page to measure.
watch(
  () => [shown.value[0]?.size.width, props.visible] as const,
  ([width, visible]) => {
    if (width && visible) zoom.fitRemembered(width);
  },
  { flush: "post", immediate: true },
);

/** Pages near the viewport get their SVG; the rest are empty boxes of the same size. */
const near = useNearViewport(pane, ".page", shown);

function pageStyle(size: { width: number; height: number }) {
  return {
    aspectRatio: `${size.width} / ${size.height}`,
    width: zoom.zoom.value === null ? undefined : `${size.width * PX_PER_PT * zoom.zoom.value}px`,
  };
}

/** A click is sent to the worker in the SVG's `viewBox` points. */
function onPreviewClick(event: MouseEvent) {
  // Leave text selection in the preview alone.
  if (!document.getSelection()?.isCollapsed) return;
  const pageEl = (event.target as Element).closest<HTMLElement>(".page");
  const page = Number(pageEl?.dataset.index);
  const size = shown.value[page]?.size;
  const rect = pageEl?.getBoundingClientRect();
  if (!size || !rect?.width) return;
  emit(
    "jump",
    page,
    ((event.clientX - rect.left) / rect.width) * size.width,
    ((event.clientY - rect.top) / rect.height) * size.height,
  );
}

/** Where a point is, in the pane's scroll coordinates; `undefined` if its page isn't shown. */
function scrollPoint(page: number, x: number, y: number): { left: number; top: number } | undefined {
  const el = pane.value;
  const pageEl = el?.querySelector<HTMLElement>(`.page[data-index="${page}"]`);
  const size = shown.value[page]?.size;
  if (!el || !pageEl || !size) return undefined;
  const pageRect = pageEl.getBoundingClientRect();
  const paneRect = el.getBoundingClientRect();
  const scale = pageRect.height / size.height;
  return {
    left: pageRect.left - paneRect.left + el.scrollLeft + x * scale,
    top: pageRect.top - paneRect.top + el.scrollTop + y * scale,
  };
}

/** Scroll a jump target into view; used by the root's "jumped" handler. */
function scrollToPosition(page: number, y: number, behavior: ScrollBehavior) {
  const target = scrollPoint(page, 0, y);
  pane.value?.scrollTo({ top: Math.max(0, (target?.top ?? 0) - 24), behavior });
}

/** The point `showPoint` marks, until the marker's animation ends. */
const marker = shallowRef<(PagePoint & { id: number }) | null>(null);
let markerId = 0;
let markerTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(markerTimer));

/**
 * Bring a point of the document (the editor's caret) into view. With
 * `reveal` it is centred and marked briefly; otherwise the pane only
 * scrolls when the point is out of view, so following the caret doesn't
 * fight the reader.
 */
function showPoint(point: PagePoint, reveal: boolean, behavior: ScrollBehavior) {
  const el = pane.value;
  const target = scrollPoint(point.page, point.x, point.y);
  if (!el || !target) return;
  // Room for a line of text above the baseline and the sticky zoom bar.
  const margin = 48;
  const visible =
    target.top - margin >= el.scrollTop &&
    target.top + margin <= el.scrollTop + el.clientHeight &&
    target.left >= el.scrollLeft &&
    target.left <= el.scrollLeft + el.clientWidth;
  if (reveal || !visible) {
    el.scrollTo({
      top: Math.max(0, target.top - el.clientHeight / 3),
      left: Math.max(0, target.left - el.clientWidth / 2),
      behavior,
    });
  }
  if (!reveal) return;
  marker.value = { ...point, id: ++markerId };
  clearTimeout(markerTimer);
  markerTimer = setTimeout(() => (marker.value = null), 1600);
}

function markerStyle(size: { width: number; height: number }) {
  const m = marker.value;
  if (!m) return undefined;
  return { left: `${(m.x / size.width) * 100}%`, top: `${(m.y / size.height) * 100}%` };
}

/**
 * Scroll so `point` sits `offset` pixels below the pane's top: the editor's
 * scroll position carried over (`usePreviewJump`'s scroll follow).
 */
function alignPoint(point: PagePoint, offset: number, behavior: ScrollBehavior) {
  const el = pane.value;
  const target = scrollPoint(point.page, point.x, point.y);
  if (!el || !target) return;
  const top = Math.max(0, target.top - offset);
  // Small differences stay put, so the preview doesn't twitch while the editor settles.
  if (Math.abs(top - el.scrollTop) < 4) return;
  el.scrollTo({ top, behavior });
}

defineExpose({ scrollToPosition, showPoint, alignPoint, zoom });
</script>

<template>
  <!-- Focusable so keyboard users can scroll it and use the zoom keys. -->
  <section
    ref="pane"
    v-show="props.visible"
    tabindex="0"
    class="preview-pane flex min-h-0 flex-col items-center-safe gap-4 overflow-auto p-4 [contain:strict] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
    aria-label="Preview"
    @click="onPreviewClick"
  >
    <!-- Pinned, so a failed compile stays in sight while scrolling. -->
    <div v-if="props.errors.length" class="pointer-events-none sticky top-0 z-10 flex flex-col gap-2 self-stretch">
      <div
        v-if="props.errors.length"
        class="preview-errors pointer-events-auto max-h-[40vh] overflow-auto rounded-md border border-danger bg-surface px-3 py-2 text-sm text-danger shadow-sm"
        @click.stop
      >
        <p v-if="props.pages.length" class="m-0 font-medium">Showing the last version that compiled</p>
        <ul class="diagnostics m-0 list-none p-0">
          <li v-for="({ diagnostic: d, path }, i) in props.errors" :key="i">
            {{ d.message }}
            <button
              v-if="path"
              type="button"
              class="ms-1 cursor-pointer rounded border border-current bg-transparent px-1.5 text-xs text-inherit focus-visible:outline-2 focus-visible:outline-accent"
              @click="emit('reveal', path)"
            >
              Show in editor
            </button>
            <small v-else-if="d.file">({{ d.file }})</small>
          </li>
        </ul>
      </div>
    </div>
    <div
      v-for="(page, i) in shown"
      :key="page.id"
      :data-index="i"
      class="page relative flex-none bg-white text-black shadow-[0_1px_4px_rgb(0_0_0_/_0.25)] [color-scheme:only_light] [&_svg]:block [&_svg]:h-auto [&_svg]:w-full after:pointer-events-none after:absolute after:inset-0 after:bg-[rgb(0_0_0_/_var(--preview-dim,0))] after:content-['']"
      :class="zoom.zoom.value === null ? 'w-full max-w-[720px]' : ''"
      :style="pageStyle(page.size)"
    >
      <!-- SVG produced by our own Typst engine. -->
      <div v-if="near.has(i)" v-html="page.svg" />
      <span
        v-if="marker?.page === i"
        :key="marker.id"
        class="caret-marker pointer-events-none absolute"
        :style="markerStyle(page.size)"
        aria-hidden="true"
      />
    </div>
    <p v-if="!props.pages.length" class="empty text-muted">Rendering…</p>
  </section>
</template>
