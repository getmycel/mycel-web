<script setup lang="ts">
/**
 * Phone chrome: one bar (pages, title, star, edit ⇄ preview, page actions)
 * above a single pane, and the page tree with the workspace menu in a drawer
 * that slides over the page. Picking a page closes the drawer.
 */
import type { PageMeta } from "@mycel/store";
import { nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from "vue";
import ActionMenu, { type MenuItem } from "../components/ui/ActionMenu.vue";
import Icon from "../components/ui/Icon.vue";
import type { ViewMode } from "../types";

const props = defineProps<{
  currentPage: PageMeta | undefined;
  /** Routine progress, kept for assistive tech; the bar has no room to show it. */
  status: string;
  offline: boolean;
  pageActions: readonly MenuItem[];
  workspaceActions: readonly MenuItem[];
}>();
const emit = defineEmits<{
  /** A command from the page or workspace menu (ids from `commands.ts`). */
  action: [id: string];
  toggleStar: [];
}>();
/** Edit or preview; a stored split shows as edit (the parent maps it). */
const mode = defineModel<ViewMode>("mode", { required: true });

const drawerOpen = shallowRef(false);
const drawer = useTemplateRef<HTMLElement>("drawer");
const opener = useTemplateRef<HTMLButtonElement>("opener");

async function openDrawer() {
  drawerOpen.value = true;
  await nextTick();
  drawer.value?.focus();
}

function closeDrawer() {
  if (!drawerOpen.value) return;
  drawerOpen.value = false;
  opener.value?.focus();
}

// Opening a page from the drawer is the end of the trip.
watch(() => props.currentPage?.id, () => (drawerOpen.value = false));

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && drawerOpen.value) {
    event.preventDefault();
    closeDrawer();
  }
}
onMounted(() => window.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));

function toggleMode() {
  mode.value = mode.value === "preview" ? "edit" : "preview";
}
</script>

<template>
  <header
    class="mobile-bar flex items-center gap-1 border-b border-line bg-surface pt-[max(0.25rem,env(safe-area-inset-top,0px))] pb-1 ps-[max(0.25rem,env(safe-area-inset-left,0px))] pe-[max(0.25rem,env(safe-area-inset-right,0px))]"
  >
    <button
      ref="opener"
      type="button"
      class="icon-button"
      aria-controls="mobile-drawer"
      :aria-expanded="drawerOpen"
      aria-label="Pages"
      @click="openDrawer"
    >
      <Icon name="sidebar" />
    </button>
    <h1 class="m-0 min-w-0 flex-1 truncate px-1 text-base font-semibold text-ink">
      {{ props.currentPage ? props.currentPage.title || "Untitled" : "Mycel" }}
    </h1>
    <p class="status sr-only">{{ props.status }}</p>
    <span
      v-if="props.offline"
      class="offline-badge shrink-0 rounded-full border border-line px-2 py-0.5 text-xs text-ink"
      >Offline</span
    >
    <button
      v-if="props.currentPage"
      type="button"
      class="star-toggle icon-button"
      :class="props.currentPage.starred ? 'text-accent' : 'text-muted'"
      :aria-pressed="props.currentPage.starred"
      aria-label="Starred"
      @click="emit('toggleStar')"
    >
      <Icon :name="props.currentPage.starred ? 'star-filled' : 'star'" />
    </button>
    <button
      v-if="props.currentPage"
      type="button"
      class="mode-toggle min-h-target shrink-0 rounded-md border border-line bg-transparent px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent"
      @click="toggleMode"
    >
      {{ mode === "preview" ? "Edit" : "Preview" }}
    </button>
    <ActionMenu
      v-if="props.currentPage"
      label="Page actions"
      :items="props.pageActions"
      @select="(id) => emit('action', id)"
    />
  </header>
  <div class="app-notices"><slot name="notices" /></div>
  <div class="shell grid min-h-0 grid-rows-[minmax(0,1fr)]">
    <slot />
  </div>

  <div v-show="drawerOpen" class="fixed inset-0 z-40">
    <button
      type="button"
      class="drawer-backdrop absolute inset-0 border-0 bg-black/40"
      aria-label="Close pages"
      tabindex="-1"
      @click="closeDrawer"
    />
    <aside
      id="mobile-drawer"
      ref="drawer"
      class="drawer absolute inset-y-0 start-0 flex w-[min(20rem,85vw)] flex-col bg-canvas shadow-xl outline-none pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] ps-[env(safe-area-inset-left,0px)]"
      tabindex="-1"
      aria-label="Pages and workspace"
    >
      <div class="flex items-center justify-between border-b border-line px-2 py-1">
        <ActionMenu
          label="Workspace"
          :items="props.workspaceActions"
          trigger-class="brand min-h-target gap-1 px-2 text-[1.05rem] font-bold text-accent"
          @select="(id) => emit('action', id)"
        >
          <template #trigger>
            Mycel
            <Icon name="chevron" class="size-3.5 rotate-90 text-muted" />
          </template>
        </ActionMenu>
        <button type="button" class="icon-button" aria-label="Close pages" @click="closeDrawer">×</button>
      </div>
      <div class="flex min-h-0 flex-1 flex-col">
        <slot name="sidebar" />
      </div>
    </aside>
  </div>
</template>
