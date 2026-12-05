<script setup lang="ts">
/** Popup for the editor's slash menu; the plugin owns filtering and keys. */
import { runSlashItem, type SlashMenuState } from "@mycel/editor";
import type { Editor } from "@tiptap/vue-3";
import { computed, nextTick, watch } from "vue";
import type { MenuPosition } from "../../composables/useEditorSession";

const props = defineProps<{
  state: SlashMenuState;
  /** Below `top`, or above `bottom` (from the window's bottom edge). */
  position: MenuPosition;
  editor: Editor;
  /** The listbox's DOM id (unique per editor pane); items are `${id}-${index}`. */
  listboxId: string;
}>();

/** The `@` menu lists references (`ref:` items); `#` and `/` list blocks. */
const label = computed(() => {
  const all = (prefix: string) => props.state.items.every((item) => item.id.startsWith(prefix));
  if (all("ref:")) return "Insert reference";
  if (all("page:")) return "Link to page";
  return "Insert block";
});

// Keep the highlighted item visible while arrowing through a scrolled list.
watch(
  () => props.state.active,
  (active) =>
    nextTick(() =>
      document
        .getElementById(`${props.listboxId}-${active}`)
        ?.scrollIntoView({ block: "nearest" }),
    ),
);
</script>

<template>
  <ul
    :id="props.listboxId"
    class="slash-menu fixed z-10 m-0 max-h-72 min-w-56 overflow-auto rounded-lg border border-line bg-surface p-1 text-ink shadow-lg"
    role="listbox"
    :aria-label="label"
    :style="
      props.position.bottom === undefined
        ? { left: `${props.position.left}px`, top: `${props.position.top}px` }
        : { left: `${props.position.left}px`, bottom: `${props.position.bottom}px` }
    "
  >
    <li
      v-for="(item, i) in props.state.items"
      :id="`${props.listboxId}-${i}`"
      :key="item.id"
      class="flex cursor-pointer items-center justify-between gap-4 rounded px-2 py-1"
      :class="{ 'bg-accent text-canvas': i === props.state.active }"
      role="option"
      :aria-selected="i === props.state.active"
      @mousedown.prevent="runSlashItem(props.editor, item)"
    >
      <span>{{ item.label }}</span><kbd class="font-mono text-xs opacity-75">{{ item.hint }}</kbd>
    </li>
  </ul>
</template>
