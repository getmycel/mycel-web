<script setup lang="ts">
/** The Tiptap document, its zoom and the generated Typst source disclosure; the `before` slot sits above the document (front matter), `after` below it (pages linking here). */
import { type Editor, EditorContent } from "@tiptap/vue-3";
import { computed, useTemplateRef } from "vue";
import { useEditorZoom } from "../../composables/useEditorZoom";
import ZoomBar from "../ui/ZoomBar.vue";

const props = defineProps<{
  editor: Editor | undefined;
  source: string;
  visible: boolean;
  /** CSS custom properties for the document (`--doc-font`, …), from its template options. */
  documentStyle?: Record<string, string>;
}>();

const pane = useTemplateRef<HTMLElement>("pane");
const zoom = useEditorZoom(pane);
// CSS `zoom` scales the column's width with its text, so lines break where the preview's do while the pane has room.
const columnStyle = computed(() => ({ ...props.documentStyle, zoom: String(zoom.zoom.value) }));
</script>

<template>
  <section
    ref="pane"
    v-show="props.visible"
    class="editor-pane flex min-h-0 flex-col overflow-auto border-e border-line bg-surface p-4 [contain:strict]"
    aria-label="Editor"
  >
    <ZoomBar :zoom="zoom" label="Editor zoom" />
    <div class="mx-auto w-full max-w-[46rem] document" :style="columnStyle">
      <slot name="before" />
      <!-- `doc-editor` tells the document apart from editors in the front matter. -->
      <EditorContent v-if="props.editor" :editor="props.editor" class="editor doc-editor" />
      <slot name="after" />
      <details class="source mt-8">
        <summary>Generated Typst</summary>
        <pre class="whitespace-pre-wrap text-xs text-muted">{{ props.source }}</pre>
      </details>
    </div>
  </section>
</template>
