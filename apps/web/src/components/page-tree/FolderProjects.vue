<script setup lang="ts">
/**
 * A local folder in the sidebar: the Typst projects found in it, one row
 * per document (chapters live in the page's document rail). The files on disk
 * are the truth; a project opens as a working copy saved back to them.
 */
import { computed, ref, useTemplateRef } from "vue";
import type { FolderStatus, LocalFolder, LocalProject } from "../../composables/useLocalFolders";
import { menuPoint, whenReleased } from "../../utils/menuPoint";
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";
import Icon from "../ui/Icon.vue";

const props = defineProps<{
  folder: LocalFolder;
  projects: readonly LocalProject[];
  status: FolderStatus;
  error?: string;
  /** The open page's project (its `rel`), if it is one of these. */
  currentRel?: string;
}>();
const emit = defineEmits<{
  open: [project: LocalProject];
  reveal: [project: LocalProject];
  refresh: [];
  allow: [];
}>();

// A right-click on a row: open it, or (desktop) show its file. Right-click only:
// opening is the row's click, and the file manager is a convenience.
const menu = useTemplateRef<InstanceType<typeof ActionMenu>>("menu");
const menuFor = ref<LocalProject>();
const menuItems = computed<MenuItem[]>(() => [
  { id: "open", label: "Open" },
  ...(menuFor.value?.path ? [{ id: "reveal", label: "Show in folder" }] : []),
]);
function onContextMenu(event: MouseEvent, project: LocalProject) {
  event.preventDefault();
  menuFor.value = project;
  whenReleased(event, () => menu.value?.openAt(menuPoint(event)));
}
function onMenu(id: string) {
  const project = menuFor.value;
  if (!project) return;
  if (id === "open") emit("open", project);
  else if (id === "reveal") emit("reveal", project);
}

/** Where a project sits in the folder, when not at the top. */
const dirOf = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
/** A `main.typ` project is named after its folder, so it sits in that folder's parent. */
const where = (project: LocalProject) =>
  project.rel === "main.typ" || project.rel.endsWith("/main.typ") ? dirOf(dirOf(project.rel)) : dirOf(project.rel);
</script>

<template>
  <section class="folder-projects side-section flex flex-col gap-px" aria-labelledby="folder-heading">
    <div class="flex items-center gap-1 px-2">
      <h2 id="folder-heading" class="side-heading mb-1 mt-1 min-w-0 flex-1 truncate text-xs font-semibold uppercase tracking-wide text-disk" :title="props.folder.path">
        Documents
      </h2>
      <button type="button" class="side-button rounded-md px-1 text-xs text-muted" :disabled="props.status === 'loading'" @click="emit('refresh')">
        Refresh
      </button>
    </div>
    <p v-if="props.folder.path" class="m-0 truncate px-2 text-xs text-muted" :title="props.folder.path">{{ props.folder.path }}</p>
    <p v-if="props.status === 'loading' && !props.projects.length" class="m-0 px-2 py-1 text-sm text-muted" role="status">Looking for Typst documents…</p>
    <div v-else-if="props.status === 'needs-access'" class="flex flex-col gap-1 px-2 py-1 text-sm">
      <p class="m-0 text-muted">The browser needs your permission to open {{ props.folder.name }} again.</p>
      <button type="button" class="side-button allow-folder rounded-md px-2 py-1 text-start text-accent" @click="emit('allow')">Allow access</button>
    </div>
    <p v-else-if="props.status === 'error'" class="m-0 px-2 py-1 text-sm text-danger" role="alert">Couldn't read the folder: {{ props.error }}</p>
    <p v-else-if="props.status === 'ready' && !props.projects.length" class="m-0 px-2 py-1 text-sm text-muted">No Typst documents here.</p>
    <ul v-if="props.projects.length" class="flat-list m-0 list-none p-0">
      <li
        v-for="project in props.projects"
        :key="project.rel"
        class="tree-row flex items-center rounded-md"
        @contextmenu="onContextMenu($event, project)"
      >
        <button
          type="button"
          class="tree-link project-link flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-start"
          :aria-current="project.rel === props.currentRel ? 'page' : undefined"
          :title="project.rel"
          @click="emit('open', project)"
        >
          <Icon name="file" />
          <span class="tree-title truncate">{{ project.title }}</span>
          <span v-if="where(project)" class="ms-auto shrink-0 truncate text-xs text-muted">{{ where(project) }}</span>
        </button>
      </li>
    </ul>
    <ActionMenu ref="menu" no-trigger :label="`Actions for ${menuFor?.title ?? 'document'}`" :items="menuItems" @select="onMenu" />
  </section>
</template>
