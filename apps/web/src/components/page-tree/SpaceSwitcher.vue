<script setup lang="ts">
/**
 * The switcher at the top of the sidebar, in two named groups so the two
 * kinds of place don't blur:
 *
 * - **Workspaces**: pages Mycel keeps and saves as you type. Switching
 *   reloads the app into the chosen one; settings are the cog at the bottom.
 * - **On this device**: the single files opened from disk ("Open files") and
 *   the local folders, saved with Ctrl+S. These only change what the sidebar
 *   lists. They carry the `disk` colour instead of the accent.
 */
import { computed } from "vue";
import type { WorkspaceEntry } from "@mycel/store";
import type { LocalFolder, Space } from "../../composables/useLocalFolders";
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";
import Icon from "../ui/Icon.vue";

const props = defineProps<{
  space: Space;
  folders: readonly LocalFolder[];
  /** Whether single files are open (the "Open files" space exists). */
  hasFiles: boolean;
  /** Whether local folders can be added here. */
  canAddFolders: boolean;
  /** The device's workspaces; empty where there's only one in memory (the embed). */
  workspaces: readonly WorkspaceEntry[];
  /** The workspace shown. */
  workspace: WorkspaceEntry | undefined;
}>();
const emit = defineEmits<{
  show: [space: Space];
  addFolder: [];
  removeFolder: [id: string];
  switchWorkspace: [id: string];
  newWorkspace: [];
}>();

const folder = computed(() => props.folders.find((f) => f.id === props.space));
const disk = computed(() => props.space !== "mycel");
const label = computed(() =>
  props.space === "files" ? "Open files" : (folder.value?.name ?? props.workspace?.name ?? "Mycel"),
);

const items = computed<MenuItem[]>(() => {
  const workspaces: MenuItem[] = props.workspaces.length
    ? props.workspaces.map((entry) => ({
        id: `workspace:${entry.id}`,
        label: entry.name,
        icon: "workspace",
        current: entry.id === props.workspace?.id && props.space === "mycel",
      }))
    : [{ id: "space:mycel", label: "Mycel workspace", icon: "workspace", current: props.space === "mycel" }];
  if (props.workspaces.length) workspaces.push({ id: "new-workspace", label: "New workspace…", icon: "plus" });
  workspaces[0].group = { heading: "Workspaces", hint: "Kept by Mycel, saved as you type" };

  const local: MenuItem[] = [];
  if (props.hasFiles) {
    local.push({ id: "space:files", label: "Open files", icon: "file", tone: "disk", current: props.space === "files" });
  }
  for (const f of props.folders) {
    local.push({ id: `space:${f.id}`, label: f.name, detail: f.path, icon: "folder", tone: "disk", current: f.id === props.space });
  }
  if (props.canAddFolders) local.push({ id: "add", label: "Add folder…", icon: "plus" });
  if (local.length) {
    local[0].group = { heading: "On this device", hint: "Files on disk, saved with Ctrl+S" };
    local[0].separatorBefore = true;
  }
  if (folder.value) {
    local.push({ id: "remove", label: `Remove ${folder.value.name} from the sidebar`, separatorBefore: true });
  }
  return [...workspaces, ...local];
});

function onSelect(id: string) {
  if (id === "add") emit("addFolder");
  else if (id === "remove" && folder.value) emit("removeFolder", folder.value.id);
  else if (id === "new-workspace") emit("newWorkspace");
  else if (id.startsWith("workspace:")) {
    const chosen = id.slice("workspace:".length);
    // The shown workspace only brings the sidebar back to its pages.
    if (chosen === props.workspace?.id) emit("show", "mycel");
    else emit("switchWorkspace", chosen);
  } else if (id.startsWith("space:")) emit("show", id.slice("space:".length));
}
</script>

<template>
  <ActionMenu
    label="Switch workspace or folder"
    :items="items"
    trigger-class="side-button space-switcher flex min-h-9 w-full min-w-0 justify-start gap-2 rounded-md px-2 py-1 text-start font-semibold"
    @select="onSelect"
  >
    <template #trigger>
      <Icon :name="props.space === 'files' ? 'file' : disk ? 'folder' : 'workspace'" :class="disk ? 'text-disk' : 'text-accent'" />
      <span class="truncate" :class="{ 'text-disk': disk }" :title="folder?.path">{{ label }}</span>
      <span class="ms-auto shrink-0 text-muted" aria-hidden="true">▾</span>
    </template>
  </ActionMenu>
</template>
