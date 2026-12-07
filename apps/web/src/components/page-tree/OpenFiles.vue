<script setup lang="ts">
/**
 * The files on disk open in the desktop app (pages that are working copies
 * of a `.mycel` or `.typ`), apart from the workspace's pages: closing one
 * never deletes anything, and its menu says so.
 */
import type { PageMeta } from "@mycel/store";
import { menuPoint, whenReleased } from "../../utils/menuPoint";
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";
import Icon from "../ui/Icon.vue";

export type FileAction = "close-file" | "show-in-folder" | "copy-into-workspace";

const props = defineProps<{
  files: readonly PageMeta[];
  currentId: string | undefined;
  /** The open file with unsaved changes (the focused one), if any. */
  dirtyId?: string;
}>();
const emit = defineEmits<{
  open: [id: string];
  action: [id: string, action: FileAction];
}>();

const actions: MenuItem[] = [
  { id: "show-in-folder", label: "Show in folder" },
  { id: "copy-into-workspace", label: "Copy into workspace" },
  { id: "close-file", label: "Close file", separatorBefore: true },
];

/** Each row's menu, so a right-click on the row opens it at the pointer. */
const menus = new Map<string, InstanceType<typeof ActionMenu>>();
function onContextMenu(event: MouseEvent, id: string) {
  event.preventDefault();
  whenReleased(event, () => menus.get(id)?.openAt(menuPoint(event)));
}

const name = (file: PageMeta) => (file.file ?? "").slice((file.file ?? "").lastIndexOf("/") + 1);
const folder = (file: PageMeta) => (file.file ?? "").slice(0, (file.file ?? "").lastIndexOf("/")) || "/";
</script>

<template>
  <section v-if="props.files.length" class="open-files side-section flex flex-col gap-px" aria-labelledby="open-files-heading">
    <h2 id="open-files-heading" class="side-heading mb-1 mt-1 px-2 text-xs font-semibold uppercase tracking-wide text-disk">
      Open files
    </h2>
    <p class="m-0 mb-1 px-2 text-xs text-muted">Each saves to its own file with Ctrl+S.</p>
    <ul class="flat-list m-0 list-none p-0">
      <li v-for="file in props.files" :key="file.id" class="tree-row flex items-center rounded-md" @contextmenu="onContextMenu($event, file.id)">
        <button
          type="button"
          class="tree-link file-link flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-start"
          :aria-current="file.id === props.currentId ? 'page' : undefined"
          :title="file.file ?? undefined"
          @click="emit('open', file.id)"
        >
          <Icon name="file" />
          <span class="tree-title truncate">{{ name(file) }}</span>
          <span v-if="file.id === props.dirtyId" class="shrink-0 text-accent" aria-label="Unsaved changes" title="Unsaved changes">●</span>
          <span class="sr-only">in {{ folder(file) }}</span>
        </button>
        <ActionMenu
          :ref="(menu) => (menu ? menus.set(file.id, menu as InstanceType<typeof ActionMenu>) : menus.delete(file.id))"
          :label="`Actions for ${name(file)}`"
          :items="actions"
          @select="(id) => emit('action', file.id, id as FileAction)"
        />
      </li>
    </ul>
  </section>
</template>
