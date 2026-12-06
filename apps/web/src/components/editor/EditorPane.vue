<script setup lang="ts">
/**
 * The Tiptap document, its zoom, the contents column beside it and the generated Typst source disclosure; the `before` slot sits above the document (front matter), `after` below it (pages linking here).
 * The contents column shows while the pane is wide enough (a container query) and the page has two headings or more.
 */
import type { OutlineEntry } from "@mycel/editor";
import { type Editor, EditorContent } from "@tiptap/vue-3";
import { computed, toRef, useTemplateRef } from "vue";
import { useContentsPreference } from "../../composables/useContentsPreference";
import { useEditorZoom } from "../../composables/useEditorZoom";
import { entryKey, useHeadingSpy } from "../../composables/useHeadingSpy";
import ZoomBar from "../ui/ZoomBar.vue";
import ContentsPanel from "./ContentsPanel.vue";
import EditorContextMenu from "./EditorContextMenu.vue";

const props = defineProps<{
  editor: Editor | undefined;
  source: string;
  visible: boolean;
  /** CSS custom properties for the document (`--doc-font`, …), from its template options. */
  documentStyle?: Record<string, string>;
  /** The document's headings, with the numbers Typst prints. */
  outline: readonly OutlineEntry[];
}>();
const emit = defineEmits<{
  /** A contents entry was chosen: the heading's block path. */
  jump: [path: number[]];
}>();

const pane = useTemplateRef<HTMLElement>("pane");
const contextMenu = useTemplateRef<InstanceType<typeof EditorContextMenu>>("contextMenu");
const zoom = useEditorZoom(pane);
const contentsShown = useContentsPreference();
const spy = useHeadingSpy({
  scroller: pane,
  editor: toRef(() => props.editor),
  entries: toRef(() => props.outline),
});

function jump(entry: OutlineEntry) {
  spy.pin(entryKey(entry));
  emit("jump", entry.path);
}
// CSS `zoom` scales the column's width with its text, so lines break where the preview's do while the pane has room.
const columnStyle = computed(() => ({ ...props.documentStyle, zoom: String(zoom.zoom.value) }));
</script>

<template>
  <!-- A size container, so the contents column can ask how wide the pane is (the pane already has size containment). -->
  <section
    ref="pane"
    v-show="props.visible"
    class="editor-pane flex min-h-0 flex-col overflow-auto border-e border-line bg-surface p-4 [contain:strict] [container-type:size]"
    aria-label="Editor"
  >
    <ZoomBar :zoom="zoom" label="Editor zoom" />
    <!-- Outside the document column: its zoom and font would scale the menu and move it off the pointer. -->
    <EditorContextMenu ref="contextMenu" :editor="props.editor" />
    <div class="flex w-full items-start justify-center gap-6">
      <!-- Outside the document column, so the zoom doesn't scale it. -->
      <ContentsPanel
        v-if="props.outline.length >= 2"
        v-model:shown="contentsShown"
        :entries="props.outline"
        :active="spy.active.value"
        @jump="jump"
      />
      <div class="w-full min-w-0 max-w-[46rem] document" :style="columnStyle">
        <slot name="before" />
        <!-- `doc-editor` tells the document apart from editors in the front matter. -->
        <EditorContent
          v-if="props.editor"
          :editor="props.editor"
          class="editor doc-editor"
          @contextmenu="contextMenu?.open($event)"
        />
        <slot name="after" />
        <details class="source mt-8">
          <summary>Generated Typst</summary>
          <pre class="whitespace-pre-wrap text-xs text-muted">{{ props.source }}</pre>
        </details>
      </div>
    </div>
  </section>
</template>
