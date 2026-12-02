<script setup lang="ts">
/**
 * The workspace's Library: everything added once and available to every
 * page, in one dialog with three tabs: Templates (the workspace's own
 * templates), Fonts and Plugins. The tab bodies live in `library/`; this
 * owns the dialog and the tab behaviour (arrow keys, Home/End, roving
 * tabindex). The tab chosen last is remembered while the app stays open.
 */
import type { LibraryFont } from "@mycel/store";
import { nextTick, ref, useId } from "vue";
import type { ImportEntry } from "../../utils/projectFiles";
import type { MyTemplate } from "../templates/TemplateGallery.vue";
import FontsPanel from "./library/FontsPanel.vue";
import PluginsPanel from "./library/PluginsPanel.vue";
import TemplatesPanel from "./library/TemplatesPanel.vue";

export type LibraryTab = "templates" | "fonts" | "plugins";

const props = defineProps<{
  /** The workspace's own templates and how to store one (see `TemplatesPanel`). */
  myTemplates: readonly MyTemplate[];
  uploadTemplate: (entries: ImportEntry[]) => Promise<string>;
  /** The workspace's fonts and the families the open page lacks (see `FontsPanel`). */
  fonts: readonly LibraryFont[];
  missingFonts: readonly string[];
  addFonts: (files: File[]) => Promise<string>;
}>();
const emit = defineEmits<{ removeTemplate: [spec: string]; removeFont: [key: string] }>();

const TABS: readonly { name: LibraryTab; label: string }[] = [
  { name: "templates", label: "Templates" },
  { name: "fonts", label: "Fonts" },
  { name: "plugins", label: "Plugins" },
];

const id = useId();
const dialog = ref<HTMLDialogElement>();
const tabButtons = ref<HTMLButtonElement[]>([]);
const tab = ref<LibraryTab>("templates");
/** The panels exist only while the dialog is open, so each opening starts with fresh statuses and drafts. */
const opened = ref(false);

/** Open the dialog on `which`, or on the tab used last. */
async function open(which?: LibraryTab) {
  if (which) tab.value = which;
  opened.value = true;
  await nextTick();
  if (!dialog.value?.open) dialog.value?.showModal();
}

function select(name: LibraryTab) {
  tab.value = name;
}

function onTabKeydown(event: KeyboardEvent) {
  const last = TABS.length - 1;
  const current = TABS.findIndex((t) => t.name === tab.value);
  let next: number;
  if (event.key === "ArrowRight") next = current === last ? 0 : current + 1;
  else if (event.key === "ArrowLeft") next = current === 0 ? last : current - 1;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = last;
  else return;
  event.preventDefault();
  const target = TABS[next];
  if (!target) return;
  select(target.name);
  tabButtons.value[next]?.focus();
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="library-dialog m-auto h-[min(40rem,calc(100dvh-2rem))] w-[min(40rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-5 text-ink open:flex open:flex-col [&:modal]:[overscroll-behavior:contain] [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
    closedby="any"
    @close="opened = false"
  >
    <div class="mb-3 flex items-center justify-between gap-4">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">Library</h1>
      <form method="dialog">
        <button
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 py-1 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          autofocus
        >
          Close
        </button>
      </form>
    </div>

    <div role="tablist" aria-label="Library" class="mb-3 flex gap-1 border-b border-line" @keydown="onTabKeydown">
      <button
        v-for="t in TABS"
        :id="`${id}-tab-${t.name}`"
        :key="t.name"
        ref="tabButtons"
        type="button"
        role="tab"
        :class="[
          'library-tab -mb-px min-h-target cursor-pointer border-0 border-b-2 bg-transparent px-3 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
          tab === t.name ? 'border-accent font-semibold' : 'border-transparent text-muted hover:text-ink',
        ]"
        :aria-selected="tab === t.name"
        :aria-controls="`${id}-panel-${t.name}`"
        :tabindex="tab === t.name ? 0 : -1"
        :data-tab="t.name"
        @click="select(t.name)"
      >
        {{ t.label }}
      </button>
    </div>

    <template v-if="opened">
      <div
        v-for="t in TABS"
        v-show="tab === t.name"
        :id="`${id}-panel-${t.name}`"
        :key="t.name"
        role="tabpanel"
        class="library-panel min-h-0 flex-1 overflow-auto"
        :aria-labelledby="`${id}-tab-${t.name}`"
        :data-panel="t.name"
        tabindex="0"
      >
        <TemplatesPanel
          v-if="t.name === 'templates'"
          :mine="props.myTemplates"
          :upload="props.uploadTemplate"
          @remove="(spec) => emit('removeTemplate', spec)"
        />
        <FontsPanel
          v-else-if="t.name === 'fonts'"
          :fonts="props.fonts"
          :missing="props.missingFonts"
          :add="props.addFonts"
          @remove="(key) => emit('removeFont', key)"
        />
        <PluginsPanel v-else />
      </div>
    </template>
  </dialog>
</template>
