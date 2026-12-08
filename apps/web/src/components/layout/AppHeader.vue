<script setup lang="ts">
/** App bar: sidebar toggle, breadcrumbs, status, view modes and page actions. */
import type { PageMeta } from "@mycel/store";
import { computed, nextTick, ref, useTemplateRef } from "vue";
import type { ViewMode } from "../../types";
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";
import Icon from "../ui/Icon.vue";
import ViewToolbar from "./ViewToolbar.vue";

const props = withDefaults(defineProps<{
  sidebarOpen: boolean;
  /** Whether there is a sidebar to toggle (the embed has one only when its host lists documents). */
  hasSidebar?: boolean;
  path: readonly PageMeta[];
  currentPage: PageMeta | undefined;
  /** Routine progress; announcements go through the root's live region. */
  status: string;
  /** The status counts the last compile's errors: shown as a button that reveals the first. */
  statusFailed?: boolean;
  offline: boolean;
  pageActions: readonly MenuItem[];
  /** Whether two panes are shown (the split button switches between them). */
  split: boolean;
  /** The file on disk the open page is the working copy of, and whether it's saved. */
  file?: { path: string; name: string; folder: string; dirty: boolean };
  /** Whether clicking the file's name renames the file (desktop, or a host that can). */
  canRenameFile?: boolean;
  /** Whether the focused pane shows its document as Typst source. */
  source?: boolean;
}>(), { hasSidebar: true, canRenameFile: false, source: false, statusFailed: false });
const emit = defineEmits<{
  toggleSidebar: [];
  openPage: [id: string];
  /** A command from the page or workspace menu (ids from `commands.ts`). */
  action: [id: string];
  toggleStar: [];
  /** Split the view, or move to the other pane when already split. */
  split: [];
  /** Show the document as Typst source, or as blocks again. */
  toggleSource: [];
  /** Reveal the last compile's first error. */
  showErrors: [];
  /** Rename the open file to `name` (the extension kept). */
  renameFile: [name: string];
}>();

const mode = defineModel<ViewMode>("mode", { required: true });

/** The file's name split for editing: the stem is edited, the extension stays. */
const fileParts = computed(() => {
  const name = props.file?.name ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? { stem: name.slice(0, dot), extension: name.slice(dot) } : { stem: name, extension: "" };
});
const renaming = ref(false);
const draft = ref("");
const renameInput = useTemplateRef<HTMLInputElement>("renameInput");

async function startRename() {
  if (!props.canRenameFile || !props.file) return;
  draft.value = fileParts.value.stem;
  renaming.value = true;
  await nextTick();
  renameInput.value?.focus();
  renameInput.value?.select();
}

/** Why `stem` can't be a file name, or "" when it can. */
function nameProblem(stem: string): string {
  if (!stem) return "The name can't be empty";
  if (/[/\\]/.test(stem)) return "The name can't contain / or \\";
  if (stem === "." || stem === "..") return "Not a file name";
  return "";
}

function finishRename(commit: boolean) {
  if (!renaming.value) return;
  renaming.value = false;
  const stem = draft.value.trim();
  if (!commit || stem === fileParts.value.stem || nameProblem(stem)) return;
  emit("renameFile", `${stem}${fileParts.value.extension}`);
}
</script>

<template>
  <header
    class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface pt-[max(0.5rem,env(safe-area-inset-top,0px))] pb-2 ps-[max(1rem,env(safe-area-inset-left,0px))] pe-[max(1rem,env(safe-area-inset-right,0px))]"
  >
    <button
      v-if="props.hasSidebar"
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
          <button
            type="button"
            class="star-toggle icon-button shrink-0"
            :class="props.currentPage.starred ? 'text-accent' : 'text-muted'"
            :aria-pressed="props.currentPage.starred"
            aria-label="Starred"
            :title="props.currentPage.starred ? 'Remove from starred' : 'Add to starred'"
            @click="emit('toggleStar')"
          >
            <Icon :name="props.currentPage.starred ? 'star-filled' : 'star'" />
          </button>
          <span
            v-if="props.file"
            class="file-badge flex min-w-0 shrink items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs text-muted"
            :title="props.file.dirty ? `${props.file.path} (unsaved changes, Ctrl+S saves)` : props.file.path"
          >
            <Icon name="file" class="size-3.5 shrink-0" />
            <span v-if="renaming" class="flex min-w-0 items-center text-ink">
              <input
                ref="renameInput"
                v-model="draft"
                class="file-rename min-w-0 rounded border border-line bg-canvas px-1 text-xs text-ink"
                :size="Math.max(8, draft.length + 1)"
                aria-label="File name"
                :aria-invalid="!!nameProblem(draft.trim())"
                :title="nameProblem(draft.trim()) || 'Enter renames, Escape cancels'"
                spellcheck="false"
                @keydown.enter.prevent="finishRename(true)"
                @keydown.escape.prevent.stop="finishRename(false)"
                @blur="finishRename(true)"
              />{{ fileParts.extension }}
            </span>
            <button
              v-else-if="props.canRenameFile"
              type="button"
              class="file-name truncate text-ink hover:underline"
              title="Rename the file"
              @click="startRename"
            >
              {{ props.file.name }}
            </button>
            <span v-else class="truncate text-ink">{{ props.file.name }}</span>
            <span v-if="props.file.folder" class="truncate max-shell:hidden">— {{ props.file.folder }}</span>
            <span v-if="props.file.dirty" class="text-accent" aria-label="Unsaved changes">●</span>
          </span>
        </li>
      </ol>
    </nav>

    <!-- Not a live region: it changes on every compile. -->
    <button
      v-if="props.statusFailed"
      type="button"
      class="status status-failed rounded-full border border-danger bg-transparent px-2 py-0.5 text-sm text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-accent"
      title="Show the first error"
      @click="emit('showErrors')"
    >
      {{ props.status }}
    </button>
    <p v-else class="status m-0 text-sm text-muted">{{ props.status }}</p>
    <!-- Visual only; the root announces going offline and back. -->
    <span
      v-if="props.offline"
      class="offline-badge rounded-full border border-line px-2 py-0.5 text-sm text-ink"
      >Offline</span
    >
    <ViewToolbar v-model="mode" />
    <button
      type="button"
      class="icon-button source-toggle"
      :aria-pressed="props.source"
      aria-keyshortcuts="Control+Alt+S Meta+Alt+S"
      aria-label="Typst source"
      :title="props.source ? 'Edit as blocks' : 'Edit the Typst source'"
      @click="emit('toggleSource')"
    >
      <Icon name="code" />
    </button>
    <button
      type="button"
      class="icon-button"
      aria-controls="workspace"
      :aria-pressed="props.split"
      aria-keyshortcuts="Control+Backslash Meta+Backslash"
      :aria-label="props.split ? 'Focus the other pane' : 'Open to the side'"
      :title="props.split ? 'Focus the other pane' : 'Open to the side'"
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
