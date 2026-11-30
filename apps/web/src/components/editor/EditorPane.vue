<script setup lang="ts">
/** The Tiptap document and the generated Typst source disclosure. */
import { type Editor, EditorContent } from "@tiptap/vue-3";

const props = defineProps<{
  editor: Editor | undefined;
  source: string;
  visible: boolean;
}>();
</script>

<template>
  <section
    v-show="props.visible"
    class="editor-pane min-h-0 overflow-auto border-e border-line bg-surface p-4 [contain:strict]"
    aria-label="Editor"
  >
    <div class="mx-auto max-w-[46rem] document">
      <EditorContent v-if="props.editor" :editor="props.editor" class="editor" />
      <details class="source mt-8">
        <summary>Generated Typst</summary>
        <pre class="whitespace-pre-wrap text-xs text-muted">{{ props.source }}</pre>
      </details>
    </div>
  </section>
</template>
