<script setup lang="ts">
/**
 * A template argument that takes content (`abstract: [...]`), edited as rich
 * text: a small editor of its own with the document's schema. The markup is
 * imported and written back through the engine, the same way as the main
 * document, so bold, emphasis, math and paragraphs survive the round trip.
 */
import { mycelExtensions, unwrapContent } from "@mycel/editor";
import type { BlockDoc } from "@mycel/engine";
import { Editor, EditorContent } from "@tiptap/vue-3";
import { onBeforeUnmount, shallowRef, watch } from "vue";

const props = defineProps<{
  /** The argument as Typst code, e.g. `[This thesis examines …]`. */
  value: string;
  label: string;
  parse: (source: string) => Promise<BlockDoc | null>;
  serialize: (doc: BlockDoc) => Promise<string>;
}>();
const emit = defineEmits<{ change: [value: string] }>();

/** Wait this long after typing stops before writing the argument back. */
const SAVE_DELAY = 400;

const editor = shallowRef<Editor>();
/** The value last loaded or written, so our own changes aren't loaded again. */
let current: string | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

const EMPTY: BlockDoc = { type: "doc", content: [{ type: "paragraph" }] };

async function load(value: string) {
  current = value;
  const markup = (unwrapContent(value) ?? "").trim();
  // Markup the importer can't read stays editable as raw Typst.
  const doc = markup
    ? ((await props.parse(markup)) ?? { type: "doc", content: [{ type: "rawTypst", attrs: { source: markup } }] })
    : EMPTY;
  if (current !== value) return;
  if (editor.value) {
    editor.value.commands.setContent(doc, { emitUpdate: false });
    return;
  }
  editor.value = new Editor({
    extensions: mycelExtensions(),
    content: doc,
    editorProps: { attributes: { "aria-label": props.label, "aria-multiline": "true" } },
    onUpdate: () => {
      clearTimeout(timer);
      timer = setTimeout(() => void save(), SAVE_DELAY);
    },
  });
}

async function save(json = editor.value?.getJSON()) {
  timer = undefined;
  if (!json) return;
  const value = `[${(await props.serialize(json as BlockDoc)).trim()}]`;
  if (value === current) return;
  current = value;
  emit("change", value);
}

watch(
  () => props.value,
  (value) => {
    if (value !== current) void load(value);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  // Write a pending change before the editor goes (switching pages, closing).
  if (timer !== undefined) {
    clearTimeout(timer);
    void save();
  }
  editor.value?.destroy();
});
</script>

<template>
  <EditorContent v-if="editor" :editor="editor" class="editor content-field" />
</template>
