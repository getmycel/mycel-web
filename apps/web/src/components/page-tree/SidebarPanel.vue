<script setup lang="ts">
/** The shell's sidebar slot: visibility and the page tree. */
import type { PageMeta } from "@mycel/store";
import { shallowRef } from "vue";
import { draggingFiles, entriesFromDrop } from "../../utils/dropEntries";
import type { ImportEntry } from "../../utils/projectFiles";
import OpenFiles, { type FileAction } from "./OpenFiles.vue";
import Sidebar from "./Sidebar.vue";

const props = defineProps<{
  visible: boolean;
  pages: readonly PageMeta[];
  /** Files on disk open as pages (desktop); listed apart from the workspace. */
  files?: readonly PageMeta[];
  /** The open file with unsaved changes, if any. */
  dirtyId?: string;
  currentId: string | undefined;
  path: readonly PageMeta[];
}>();
const emit = defineEmits<{
  open: [id: string];
  /** Open `id` in the other pane (creating it), leaving this one as it is. */
  openToSide: [id: string];
  add: [parentId: string | null, kind: "page" | "folder"];
  fromTemplate: [];
  /** Files chosen with "Import…" or dropped on the sidebar. */
  import: [entries: ImportEntry[]];
  rename: [id: string, title: string];
  star: [id: string, starred: boolean];
  remove: [id: string];
  move: [id: string, parentId: string | null, beforeId: string | undefined];
  /** Close, show or move an open file. */
  fileAction: [id: string, action: FileAction];
}>();

/**
 * Dropping files or folders on the sidebar imports them. Enter/leave fire
 * for every child, so the highlight counts them.
 */
const fileDrag = shallowRef(0);
function onDragEnter(event: DragEvent) {
  if (draggingFiles(event)) fileDrag.value++;
}
function onDragOver(event: DragEvent) {
  if (!draggingFiles(event) || !event.dataTransfer) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
}
function onDragLeave(event: DragEvent) {
  if (draggingFiles(event)) fileDrag.value = Math.max(0, fileDrag.value - 1);
}
async function onDrop(event: DragEvent) {
  if (!draggingFiles(event) || !event.dataTransfer) return;
  event.preventDefault();
  fileDrag.value = 0;
  const entries = await entriesFromDrop(event.dataTransfer);
  if (entries.length) emit("import", entries);
}
</script>

<template>
  <nav
    v-show="props.visible"
    id="sidebar"
    class="sidebar flex min-h-0 max-h-[40dvh] flex-col gap-3 overflow-auto border-b border-line bg-canvas px-2 py-3 shell:max-h-none shell:border-b-0 shell:border-e"
    aria-label="Pages"
    :data-file-drop="fileDrag > 0 || undefined"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <OpenFiles
      :files="props.files ?? []"
      :current-id="props.currentId"
      :dirty-id="props.dirtyId"
      @open="(id) => emit('open', id)"
      @action="(id, action) => emit('fileAction', id, action)"
    />
    <Sidebar
      :pages="props.pages"
      :current-id="props.currentId"
      :path="props.path"
      @open="(id) => emit('open', id)"
      @open-to-side="(id) => emit('openToSide', id)"
      @add="(parentId, kind) => emit('add', parentId, kind)"
      @from-template="emit('fromTemplate')"
      @import="(entries) => emit('import', entries)"
      @rename="(id, title) => emit('rename', id, title)"
      @star="(id, starred) => emit('star', id, starred)"
      @remove="(id) => emit('remove', id)"
      @move="(id, parentId, beforeId) => emit('move', id, parentId, beforeId)"
    />
  </nav>
</template>
