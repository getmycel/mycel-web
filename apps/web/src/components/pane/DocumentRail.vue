<script setup lang="ts">
/**
 * The document rail beside the editor (above it on phones): two tabs,
 * Contents (the page's headings) and Files (the page's files, with a badge
 * counting the unused ones). A tab shows only when it has something to show;
 * the pane leaves the rail out when neither does. Folded, the rail is a 36px
 * strip of buttons that open it at a tab. Its width, fold and tab are shared
 * by every pane and remembered.
 */
import type { OutlineEntry } from "@mycel/editor";
import { computed, nextTick, useId, useTemplateRef } from "vue";
import type { PageFileEntry } from "../../composables/usePageFiles";
import { type RailTab, useRailTab } from "../../composables/useRailTab";
import { useStoredWidth } from "../../composables/useStoredWidth";
import { fileGroups, unusedRows } from "../../utils/fileGroups";
import Icon from "../ui/Icon.vue";
import ResizeHandle from "../ui/ResizeHandle.vue";
import ContentsList from "./ContentsList.vue";
import FilesList from "./FilesList.vue";

const props = defineProps<{
  /** The headings, numbered as Typst prints them; a list of fewer than two isn't offered. */
  outline: readonly OutlineEntry[];
  /** The key of the heading the reader is at. */
  active: string | null;
  /** The page's files besides `main.typ`; none means no Files tab. */
  entries: readonly PageFileEntry[];
  includes: readonly string[];
  used: ReadonlySet<string> | null;
  current: string | null;
  /** Above the page (phones) instead of beside it. */
  top: boolean;
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
}>();
const emit = defineEmits<{
  jump: [entry: OutlineEntry];
  show: [path: string | null];
  add: [files: File[]];
  remove: [paths: string[]];
}>();
const folded = defineModel<boolean>("folded", { required: true });

/** The rail's width beside the editor, dragged from its edge (the key is from when it held only files). */
const railWidth = useStoredWidth("mycel:files-rail-width", 224, 160, 480);
const chosen = useRailTab();

const hasContents = computed(() => props.outline.length >= 2);
const hasFiles = computed(() => props.entries.length > 0);
/** The tab shown: the chosen one, or the other when the chosen one has nothing. */
const tab = computed<RailTab>(() => {
  if (chosen.value === "contents") return hasContents.value ? "contents" : "files";
  return hasFiles.value ? "files" : "contents";
});
const tabs = computed(() =>
  [
    { id: "contents" as const, label: "Contents", icon: "contents" as const, shown: hasContents.value },
    { id: "files" as const, label: "Files", icon: "file" as const, shown: hasFiles.value },
  ].filter((t) => t.shown),
);
const unused = computed(() => unusedRows(fileGroups(props.entries, props.includes, props.used)).length);

const id = useId();
const contents = useTemplateRef<InstanceType<typeof ContentsList>>("contents");
const files = useTemplateRef<InstanceType<typeof FilesList>>("files");

function choose(next: RailTab) {
  chosen.value = next;
  folded.value = false;
}

/** Arrow keys move between the tabs (and choose them), as tab lists do. */
function onTabKeydown(event: KeyboardEvent) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
  const list = tabs.value;
  const at = list.findIndex((t) => t.id === tab.value);
  const next =
    event.key === "Home" ? list[0]
    : event.key === "End" ? list[list.length - 1]
    : list[(at + (event.key === "ArrowRight" ? 1 : list.length - 1)) % list.length];
  if (!next) return;
  event.preventDefault();
  choose(next.id);
  void nextTick(() => document.getElementById(`${id}-tab-${next.id}`)?.focus());
}

/** Open the rail at `which` and focus its current row. */
async function focus(which: RailTab) {
  choose(which);
  await nextTick();
  if (tab.value === "files") files.value?.focus();
  else contents.value?.focus();
}

defineExpose({ focus });

const stripButton =
  "rail-open relative flex min-h-target min-w-target cursor-pointer items-center justify-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-muted [font-family:inherit] hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";
</script>

<template>
  <aside
    class="document-rail relative flex min-h-0 min-w-0 flex-col bg-surface"
    :class="[
      props.top ? 'border-b border-line' : 'border-e border-line',
      props.top && !folded ? 'max-h-[45dvh]' : '',
      !props.top && folded ? 'w-9 items-center py-1' : '',
    ]"
    :style="!props.top && !folded ? { width: `${railWidth.width.value}px` } : undefined"
    :data-folded="folded"
    :data-tab="tab"
    aria-label="Document"
  >
    <ResizeHandle v-if="!props.top && !folded" :size="railWidth" label="Resize the contents and files" />

    <!-- Folded: one button per tab opens the rail there. -->
    <div v-if="folded" class="flex gap-1" :class="props.top ? 'items-center px-1' : 'flex-col'">
      <button
        v-for="t in tabs"
        :key="t.id"
        type="button"
        :class="[stripButton, `rail-open-${t.id}`]"
        :aria-label="t.id === 'files' && unused ? `Show files (${unused} unused)` : `Show ${t.label.toLowerCase()}`"
        :title="`Show ${t.label.toLowerCase()}`"
        @click="choose(t.id)"
      >
        <Icon :name="t.icon" />
        <span v-if="props.top" class="text-xs font-semibold tracking-wide uppercase">{{ t.label }}</span>
        <span
          v-if="t.id === 'files' && unused"
          aria-hidden="true"
          class="absolute end-0.5 top-0.5 size-2 rounded-full bg-warn"
        />
      </button>
    </div>

    <template v-else>
      <div class="flex min-h-target shrink-0 items-center gap-1 border-b border-line ps-1 pe-0.5">
        <div role="tablist" aria-label="Document" class="flex min-w-0 flex-1 gap-0.5" @keydown="onTabKeydown">
          <button
            v-for="t in tabs"
            :id="`${id}-tab-${t.id}`"
            :key="t.id"
            type="button"
            role="tab"
            class="rail-tab flex min-h-target min-w-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 text-xs font-semibold tracking-wide text-muted uppercase [font-family:inherit] hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-selected:bg-ink/8 aria-selected:text-ink"
            :class="`rail-tab-${t.id}`"
            :aria-selected="tab === t.id"
            :aria-controls="`${id}-panel`"
            :tabindex="tab === t.id ? 0 : -1"
            @click="choose(t.id)"
          >
            <span class="truncate">{{ t.label }}</span>
            <span
              v-if="t.id === 'files' && unused"
              class="unused-badge shrink-0 rounded-full border border-warn/60 px-1.5 text-[0.65rem] font-medium tracking-normal text-warn normal-case"
              :title="`${unused} ${unused === 1 ? 'file' : 'files'} not used`"
            >{{ unused }} unused</span>
          </button>
        </div>
        <button
          type="button"
          class="icon-button rail-fold min-h-target min-w-target shrink-0"
          :aria-label="props.top ? 'Hide contents and files' : 'Fold contents and files'"
          :title="props.top ? 'Hide' : 'Fold'"
          aria-expanded="true"
          :aria-controls="`${id}-panel`"
          @click="folded = true"
        >
          <Icon name="chevron" :class="props.top ? '-rotate-90' : 'rotate-180'" />
        </button>
      </div>
      <div :id="`${id}-panel`" role="tabpanel" :aria-labelledby="`${id}-tab-${tab}`" class="flex min-h-0 flex-1 flex-col pt-1">
        <ContentsList
          v-if="tab === 'contents'"
          ref="contents"
          :entries="props.outline"
          :active="props.active"
          @jump="(entry) => emit('jump', entry)"
        />
        <FilesList
          v-else
          ref="files"
          :entries="props.entries"
          :includes="props.includes"
          :used="props.used"
          :current="props.current"
          :read="props.read"
          @show="(path) => emit('show', path)"
          @add="(added) => emit('add', added)"
          @remove="(paths) => emit('remove', paths)"
        />
      </div>
    </template>
  </aside>
</template>
