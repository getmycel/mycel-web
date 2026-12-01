<script setup lang="ts">
/** App bar: sidebar toggle, breadcrumbs, status, view modes and page actions. */
import type { PageMeta } from "@mycel/store";
import type { ViewMode } from "../../types";
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";
import Icon from "../ui/Icon.vue";
import ViewToolbar from "./ViewToolbar.vue";

const props = defineProps<{
  sidebarOpen: boolean;
  path: readonly PageMeta[];
  currentPage: PageMeta | undefined;
  /** Routine progress; announcements go through the root's live region. */
  status: string;
  offline: boolean;
  pageActions: readonly MenuItem[];
  /** Whether two panes are shown (the split button switches between them). */
  split: boolean;
}>();
const emit = defineEmits<{
  toggleSidebar: [];
  openPage: [id: string];
  action: [id: string];
  /** Split the view, or move to the other pane when already split. */
  split: [];
}>();

const mode = defineModel<ViewMode>("mode", { required: true });
</script>

<template>
  <header
    class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface pt-[max(0.5rem,env(safe-area-inset-top,0px))] pb-2 ps-[max(1rem,env(safe-area-inset-left,0px))] pe-[max(1rem,env(safe-area-inset-right,0px))]"
  >
    <button
      type="button"
      class="icon-button"
      aria-controls="sidebar"
      :aria-expanded="props.sidebarOpen"
      aria-keyshortcuts="Control+Alt+B Meta+Alt+B"
      :aria-label="props.sidebarOpen ? 'Hide sidebar' : 'Show sidebar'"
      @click="emit('toggleSidebar')"
    >
      <Icon name="sidebar" />
    </button>

    <strong class="brand px-2 text-[1.05rem] text-accent">Mycel</strong>

    <nav class="breadcrumbs min-w-0 flex-1" aria-label="Breadcrumbs">
      <ol class="flex min-w-0 items-center gap-1 overflow-hidden">
        <li
          v-for="(p, i) in props.path"
          :key="p.id"
          class="flex min-w-0 items-center gap-1"
          :class="i ? `before:mr-1 before:text-muted before:content-['/']` : ''"
        >
          <button
            v-if="p.kind === 'page'"
            type="button"
            class="crumb min-w-0 truncate rounded px-1 py-0.5 text-muted"
            @click="emit('openPage', p.id)"
          >
            {{ p.title }}
          </button>
          <span
            v-else
            class="crumb min-w-0 truncate rounded px-1 py-0.5 text-muted"
            >{{ p.title }}</span
          >
        </li>
        <li
          v-if="props.currentPage"
          class="flex min-w-0 items-center gap-1"
          :class="
            props.path.length
              ? `before:mr-1 before:text-muted before:content-['/']`
              : ''
          "
        >
          <span
            class="crumb min-w-0 truncate px-1 py-0.5 font-semibold text-ink"
            aria-current="page"
          >
            {{ props.currentPage.title || "Untitled" }}
          </span>
        </li>
      </ol>
    </nav>

    <!-- Not a live region: it changes on every compile. -->
    <p class="status m-0 text-sm text-muted">{{ props.status }}</p>
    <!-- Visual only; the root announces going offline and back. -->
    <span
      v-if="props.offline"
      class="offline-badge rounded-full border border-line px-2 py-0.5 text-sm text-ink"
      >Offline</span
    >
    <ViewToolbar v-model="mode" />
    <button
      type="button"
      class="icon-button"
      aria-controls="workspace"
      :aria-pressed="props.split"
      aria-keyshortcuts="Control+Backslash Meta+Backslash"
      :aria-label="props.split ? 'Focus the other pane' : 'Split the view'"
      @click="emit('split')"
    >
      <Icon name="split" />
    </button>
    <ActionMenu
      v-if="props.currentPage"
      label="Page actions"
      :items="props.pageActions"
      @select="(id) => emit('action', id)"
    />
  </header>
</template>
