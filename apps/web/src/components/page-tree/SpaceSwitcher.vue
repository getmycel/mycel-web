<script setup lang="ts">
/**
 * The switcher at the top of the sidebar: the device's workspaces (switching
 * reloads the app into the chosen one), a new workspace and the shown one's
 * settings; then the single files opened from disk and the local folders,
 * which only change what the sidebar lists.
 */
import { computed } from "vue";
import type { WorkspaceEntry } from "@mycel/store";
import type { LocalFolder, Space } from "../../composables/useLocalFolders";
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";
import Icon from "../ui/Icon.vue";

const props = defineProps<{
  space: Space;
  folders: readonly LocalFolder[];
  /** Whether single files are open (the "Local files" space exists). */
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
  workspaceSettings: [];
}>();

const folder = computed(() => props.folders.find((f) => f.id === props.space));
const label = computed(() =>
  props.space === "files" ? "Local files" : (folder.value?.name ?? props.workspace?.name ?? "Mycel"),
);
const local = computed(() => props.space !== "mycel");

const items = computed<MenuItem[]>(() => {
  const list: MenuItem[] = props.workspaces.length
    ? props.workspaces.map((entry) => ({
        id: `workspace:${entry.id}`,
        label: entry.name,
        current: entry.id === props.workspace?.id && props.space === "mycel",
      }))
    : [{ id: "space:mycel", label: "Mycel workspace" }];
  if (props.workspaces.length) {
    list.push({ id: "new-workspace", label: "New workspace…", separatorBefore: true });
    list.push({ id: "workspace-settings", label: "Workspace settings…" });
  }
  if (props.hasFiles) list.push({ id: "space:files", label: "Local files", separatorBefore: true });
  props.folders.forEach((f, i) =>
    list.push({ id: `space:${f.id}`, label: f.name, separatorBefore: i === 0 && !props.hasFiles }),
  );
  if (props.canAddFolders) list.push({ id: "add", label: "Add folder…", separatorBefore: true });
  if (folder.value) list.push({ id: "remove", label: `Remove ${folder.value.name} from the sidebar` });
  return list;
});

function onSelect(id: string) {
  if (id === "add") emit("addFolder");
  else if (id === "remove" && folder.value) emit("removeFolder", folder.value.id);
  else if (id === "new-workspace") emit("newWorkspace");
  else if (id === "workspace-settings") emit("workspaceSettings");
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
    label="Switch workspace"
    :items="items"
    trigger-class="side-button space-switcher flex min-h-9 w-full min-w-0 justify-start gap-2 rounded-md px-2 py-1 text-start font-semibold"
    @select="onSelect"
  >
    <template #trigger>
      <Icon :name="local ? 'folder' : 'page'" />
      <span class="truncate" :class="{ 'text-accent': local }" :title="folder?.path">{{ label }}</span>
      <span class="ms-auto shrink-0 text-muted" aria-hidden="true">▾</span>
    </template>
  </ActionMenu>
</template>
