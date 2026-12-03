<script setup lang="ts">
/**
 * One chapter in "Whole document" mode: a block editor bound to the
 * chapter's Yjs fragment, under a thin divider naming its file. Its edits
 * reach the engine as file updates (`usePageFiles`), like any source edit.
 * Blocks that show their rendering (math, calls) show their Typst here;
 * open the chapter on its own to see them rendered.
 */
import { mycelExtensions } from "@mycel/editor";
import Collaboration from "@tiptap/extension-collaboration";
import { Editor, EditorContent } from "@tiptap/vue-3";
import { onBeforeUnmount, shallowRef, watch } from "vue";
import type * as Y from "yjs";

const props = defineProps<{
  path: string;
  fragment: Y.XmlFragment;
  resolveImage?: (src: string) => Promise<string | undefined>;
}>();
const emit = defineEmits<{ open: [path: string] }>();

const editor = shallowRef<Editor>();

watch(
  () => props.fragment,
  (fragment) => {
    editor.value?.destroy();
    editor.value = new Editor({
      extensions: [
        ...mycelExtensions({ history: false, resolveImage: props.resolveImage }),
        Collaboration.configure({ fragment }),
      ],
    });
  },
  { immediate: true },
);

onBeforeUnmount(() => editor.value?.destroy());

defineExpose({
  /** Put the caret in this chapter and scroll it into view. */
  focus() {
    editor.value?.commands.focus("start", { scrollIntoView: true });
  },
});
</script>

<template>
  <section class="chapter-editor" :data-path="props.path" :aria-label="`Chapter ${props.path}`">
    <div class="chapter-divider flex items-center gap-2 py-2 text-xs text-muted">
      <span class="h-px flex-1 bg-line" aria-hidden="true"></span>
      <button type="button" class="chapter-name rounded px-1 font-mono hover:text-ink" :title="`Open ${props.path} on its own`" @click="emit('open', props.path)">
        {{ props.path }}
      </button>
      <span class="h-px flex-1 bg-line" aria-hidden="true"></span>
    </div>
    <EditorContent v-if="editor" :editor="editor" class="editor doc-editor" />
  </section>
</template>
