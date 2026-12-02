<script setup lang="ts">
/**
 * The contents column beside the document: the page's headings, indented by
 * level and numbered as Typst prints them, with the one the reader is at
 * marked. A button at its top hides the column (collapsed, only that button
 * stays, so the column can come back).
 */
import type { OutlineEntry } from "@mycel/editor";
import { nextTick, useId, useTemplateRef, watch } from "vue";
import { entryKey } from "../../composables/useHeadingSpy";
import Icon from "../ui/Icon.vue";

const props = defineProps<{
  entries: readonly OutlineEntry[];
  /** The key (`entryKey`) of the heading the reader is at. */
  active: string | null;
}>();
const shown = defineModel<boolean>("shown", { required: true });
const emit = defineEmits<{ jump: [entry: OutlineEntry] }>();

const listId = useId();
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
</script>

<template>
  <div
    class="contents-panel sticky top-2 hidden max-h-[calc(100cqb-1rem)] shrink-0 flex-col self-start @min-[56rem]:flex"
    :class="shown ? 'w-52' : ''"
    :data-shown="shown"
  >
    <div class="flex items-center justify-between gap-2">
      <span
        v-if="shown"
        aria-hidden="true"
        class="ps-2 text-xs font-semibold tracking-wide text-muted uppercase"
        >Contents</span
      >
      <button
        type="button"
        class="icon-button contents-toggle min-h-target min-w-target"
        :aria-expanded="shown"
        :aria-controls="listId"
        :aria-label="shown ? 'Hide contents' : 'Show contents'"
        :title="shown ? 'Hide contents' : 'Show contents'"
        @click="shown = !shown"
      >
        <Icon name="contents" />
      </button>
    </div>
    <nav :id="listId" v-show="shown" ref="list" aria-label="Contents" class="mt-1 min-h-0 overflow-y-auto">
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
  </div>
</template>
