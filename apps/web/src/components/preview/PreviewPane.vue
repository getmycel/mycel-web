<script setup lang="ts">
/** Generated preview pages, diagnostics and click-to-block coordinates. */
import type { LocatedDiagnostic } from "@mycel/engine";
import { useTemplateRef } from "vue";

const props = defineProps<{
  pages: readonly string[];
  /** Errors of the last compile; `path` is the block an error points at, if any. */
  errors: readonly LocatedDiagnostic[];
  visible: boolean;
}>();
const emit = defineEmits<{
  jump: [page: number, x: number, y: number];
  reveal: [path: number[]];
}>();

const pane = useTemplateRef<HTMLElement>("pane");

/** A click is sent to the worker in the SVG's `viewBox` points. */
function onPreviewClick(event: MouseEvent) {
  // Leave text selection in the preview alone.
  if (!document.getSelection()?.isCollapsed) return;
  const pageEl = (event.target as Element).closest<HTMLElement>(".page");
  const svg = pageEl?.querySelector<SVGSVGElement>("svg");
  if (!pageEl || !svg) return;
  const page = [...(pane.value?.querySelectorAll(".page") ?? [])].indexOf(pageEl);
  const box = svg.viewBox.baseVal;
  const rect = svg.getBoundingClientRect();
  if (page < 0 || !box.width || !rect.width) return;
  emit(
    "jump",
    page,
    ((event.clientX - rect.left) / rect.width) * box.width,
    ((event.clientY - rect.top) / rect.height) * box.height,
  );
}

/** Scroll a jump target into view; used by the root's "jumped" handler. */
function scrollToPosition(page: number, y: number, behavior: ScrollBehavior) {
  const el = pane.value;
  const svg = el?.querySelectorAll<HTMLElement>(".page")[page]?.querySelector("svg");
  if (!el || !svg) return;
  const svgRect = svg.getBoundingClientRect();
  const scale = svgRect.height / (svg.viewBox.baseVal.height || 1);
  const top =
    svgRect.top - el.getBoundingClientRect().top + el.scrollTop + y * scale;
  el.scrollTo({ top: Math.max(0, top - 24), behavior });
}

defineExpose({ scrollToPosition });
</script>

<template>
  <section
    ref="pane"
    v-show="props.visible"
    class="preview-pane flex min-h-0 flex-col items-center gap-4 overflow-auto p-4 [contain:strict]"
    aria-label="Preview"
    @click="onPreviewClick"
  >
    <ul v-if="props.errors.length" class="diagnostics self-stretch text-danger">
      <li v-for="({ diagnostic: d, path }, i) in props.errors" :key="i">
        {{ d.message }}
        <button
          v-if="path"
          type="button"
          class="ms-1 cursor-pointer rounded border border-current bg-transparent px-1.5 text-xs text-inherit focus-visible:outline-2 focus-visible:outline-accent"
          @click.stop="emit('reveal', path)"
        >
          Show in editor
        </button>
        <small v-else-if="d.file">({{ d.file }})</small>
      </li>
    </ul>
    <!-- SVG produced by our own Typst engine. -->
    <div
      v-for="(page, i) in props.pages"
      :key="i"
      class="page w-full max-w-[720px] bg-white text-black shadow-[0_1px_4px_rgb(0_0_0_/_0.25)] [color-scheme:only_light] [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
      v-html="page"
    />
    <p v-if="!props.pages.length" class="empty text-muted">Rendering…</p>
  </section>
</template>
