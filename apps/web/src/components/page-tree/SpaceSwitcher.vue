<script setup lang="ts">
/**
 * The switcher at the top of the sidebar: the Mycel workspace, the single
 * files opened from disk, or one of the local folders; adding and removing
 * folders. Switching only changes what the sidebar lists.
 */
import { computed } from "vue";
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
}>();
const emit = defineEmits<{
  show: [space: Space];
  addFolder: [];
  removeFolder: [id: string];
}>();

const folder = computed(() => props.folders.find((f) => f.id === props.space));
const label = computed(() => (props.space === "files" ? "Local files" : (folder.value?.name ?? "Mycel")));
const local = computed(() => props.space !== "mycel");

const items = computed<MenuItem[]>(() => {
  const list: MenuItem[] = [{ id: "space:mycel", label: "Mycel workspace" }];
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
  else if (id.startsWith("space:")) emit("show", id.slice("space:".length));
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
