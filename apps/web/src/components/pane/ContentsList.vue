<script setup lang="ts">
/**
 * The document rail's Contents tab: the page's headings, indented by level
 * and numbered as Typst prints them, with the one the reader is at marked.
 */
import type { OutlineEntry } from "@mycel/editor";
import { nextTick, useTemplateRef, watch } from "vue";
import { entryKey } from "../../composables/useHeadingSpy";

const props = defineProps<{
  entries: readonly OutlineEntry[];
  /** The key (`entryKey`) of the heading the reader is at. */
  active: string | null;
}>();
const emit = defineEmits<{ jump: [entry: OutlineEntry] }>();

const list = useTemplateRef<HTMLElement>("list");

// A long list scrolls on its own: keep the current entry in view.
watch(
  () => props.active,
  async (key) => {
    await nextTick();
    const box = list.value;
    const entry = key === null ? null : box?.querySelector<HTMLElement>(`[data-key="${key}"]`);
    if (!box || !entry) return;
    if (entry.offsetTop < box.scrollTop) box.scrollTop = entry.offsetTop;
    else if (entry.offsetTop + entry.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = entry.offsetTop + entry.offsetHeight - box.clientHeight;
  },
);

/** Focus the current entry (the first when none is current). */
function focus() {
  const current = list.value?.querySelector<HTMLElement>(".contents-entry[aria-current=location]");
  (current ?? list.value?.querySelector<HTMLElement>(".contents-entry"))?.focus();
}

defineExpose({ focus });
</script>

<template>
  <nav ref="list" aria-label="Contents" class="contents-list relative min-h-0 flex-1 overflow-y-auto px-1 pb-1">
    <ol class="m-0 list-none p-0">
      <li
        v-for="entry in props.entries"
        :key="entryKey(entry)"
        :style="{ paddingInlineStart: `${(entry.level - 1) * 0.75}rem` }"
        :data-key="entryKey(entry)"
      >
        <button
          type="button"
          class="contents-entry min-h-target w-full cursor-pointer rounded-sm border-0 border-s-2 border-solid border-s-transparent bg-transparent py-0.5 ps-2 pe-1 text-start text-sm text-muted [font:inherit] hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent aria-[current=location]:border-s-accent aria-[current=location]:font-semibold aria-[current=location]:text-ink"
          :aria-current="entryKey(entry) === props.active ? 'location' : undefined"
          @click="emit('jump', entry)"
        >
          <span v-if="entry.number" class="contents-number me-1.5 tabular-nums">{{ entry.number }}</span
          >{{ entry.text }}
        </button>
      </li>
    </ol>
  </nav>
</template>
