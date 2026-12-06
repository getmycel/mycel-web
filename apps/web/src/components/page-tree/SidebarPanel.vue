<script setup lang="ts">
/**
 * The shell's sidebar slot: visibility, the workspace switcher, and what the
 * chosen workspace holds (the page tree, the open files, or a local
 * folder's Typst documents).
 */
import type { PageMeta, WorkspaceEntry } from "@mycel/store";
import { computed, shallowRef } from "vue";
import type { LocalFolders } from "../../composables/useLocalFolders";
import { draggingFiles, entriesFromDrop } from "../../utils/dropEntries";
import type { ImportEntry } from "../../utils/projectFiles";
import FolderProjects from "./FolderProjects.vue";
import OpenFiles, { type FileAction } from "./OpenFiles.vue";
import type { MenuItem } from "../ui/ActionMenu.vue";
import Sidebar from "./Sidebar.vue";
import SidebarFooter from "./SidebarFooter.vue";
import SpaceSwitcher from "./SpaceSwitcher.vue";

const props = defineProps<{
  visible: boolean;
  pages: readonly PageMeta[];
  /** Files on disk open as pages; listed apart from the workspace. */
  files?: readonly PageMeta[];
  /** The open file with unsaved changes, if any. */
  dirtyId?: string;
  currentId: string | undefined;
  path: readonly PageMeta[];
  /** Local folders, where this app has them. */
  local?: LocalFolders;
  /** The device's workspaces (none in the embed) and the one shown. */
  workspaces?: readonly WorkspaceEntry[];
  workspace?: WorkspaceEntry;
  /** The "Mycel" menu at the bottom (library, shortcuts, about). */
  appActions?: readonly MenuItem[];
}>();

const space = computed(() => {
  const chosen = props.local?.space.value ?? "mycel";
  // "Local files" is gone once the last one is closed.
  return chosen === "files" && !props.files?.length ? "mycel" : chosen;
});
const folder = computed(() => (space.value === "mycel" || space.value === "files" ? undefined : props.local?.current.value));
/** The open page's project in the shown folder, by the file it is a copy of. */
const currentRel = computed(() => {
  const at = folder.value;
  const file = props.files?.find((f) => f.id === props.currentId)?.file;
  if (!at || !file) return undefined;
  const prefix = at.path ? `${at.path.replace(/[\\/]+$/, "")}/` : `${at.name}/`;
  return file.startsWith(prefix) ? file.slice(prefix.length) : undefined;
});
const showSwitcher = computed(() => !!props.workspaces?.length || !!props.local?.supported || !!props.files?.length);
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
  switchWorkspace: [id: string];
  newWorkspace: [];
  workspaceSettings: [];
  /** A command from the "Mycel" menu (ids from `commands.ts`). */
  action: [id: string];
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
    <SpaceSwitcher
      v-if="showSwitcher"
      :space="space"
      :folders="props.local?.folders.value ?? []"
      :has-files="!!props.files?.length"
      :can-add-folders="!!props.local?.supported"
      @show="(next) => props.local?.show(next)"
      @add-folder="props.local?.add()"
      :workspaces="props.workspaces ?? []"
      :workspace="props.workspace"
      @remove-folder="(id) => props.local?.remove(id)"
      @switch-workspace="(id) => emit('switchWorkspace', id)"
      @new-workspace="emit('newWorkspace')"
    />
    <OpenFiles
      v-if="space === 'files'"
      :files="props.files ?? []"
      :current-id="props.currentId"
      :dirty-id="props.dirtyId"
      @open="(id) => emit('open', id)"
      @action="(id, action) => emit('fileAction', id, action)"
    />
    <FolderProjects
      v-else-if="folder && props.local"
      :folder="folder"
      :projects="props.local.projects.value"
      :status="props.local.status.value"
      :error="props.local.error.value"
      :current-rel="currentRel"
      @open="(project) => props.local?.open(project)"
      @reveal="(project) => props.local?.reveal(project)"
      @refresh="props.local?.refresh()"
      @allow="props.local?.allow()"
    />
    <Sidebar
      v-else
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
    <SidebarFooter
      :actions="props.appActions ?? []"
      :can-set-up="!!props.workspace"
      @action="(id) => emit('action', id)"
      @workspace-settings="emit('workspaceSettings')"
    />
  </nav>
</template>
