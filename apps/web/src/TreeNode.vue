<script setup lang="ts">
/**
 * One row of the sidebar's page tree, with its children below it. A
 * disclosure button expands it, the title opens the page (or toggles a
 * folder), and "+" and "⋯" act on it. Everything stays in the Tab order: a
 * navigation list with disclosures, not an ARIA tree widget.
 */
import type { PageMeta } from "@mycel/store";
import { computed, nextTick, ref } from "vue";
import ActionMenu, { type MenuItem } from "./ActionMenu.vue";
import Icon from "./Icon.vue";

const props = defineProps<{
  node: PageMeta;
  level: number;
  currentId: string | undefined;
  children: (id: string | null) => PageMeta[];
  isExpanded: (id: string) => boolean;
}>();
const emit = defineEmits<{
  open: [id: string];
  toggle: [id: string];
  /** Add a page or folder inside `parentId`. */
  add: [parentId: string, kind: "page" | "folder"];
  rename: [id: string, title: string];
  star: [id: string, starred: boolean];
  remove: [id: string];
  /** Keyboard alternative to dragging: one step among siblings, or out of the parent. */
  move: [id: string, step: "up" | "down" | "out"];
}>();

const kids = computed(() => props.children(props.node.id));
const open = computed(() => props.isExpanded(props.node.id));
const isFolder = computed(() => props.node.kind === "folder");

const siblings = computed(() => props.children(props.node.parentId));
const actions = computed<MenuItem[]>(() => {
  const index = siblings.value.findIndex((p) => p.id === props.node.id);
  return [
    { id: "page", label: "New page inside" },
    { id: "folder", label: "New folder inside" },
    { id: "rename", label: "Rename" },
    { id: "star", label: props.node.starred ? "Remove from starred" : "Add to starred" },
    ...(index > 0 ? [{ id: "up", label: "Move up" }] : []),
    ...(index >= 0 && index < siblings.value.length - 1 ? [{ id: "down", label: "Move down" }] : []),
    ...(props.node.parentId ? [{ id: "out", label: "Move out of parent" }] : []),
    { id: "remove", label: isFolder.value ? "Delete folder" : "Delete page", danger: true },
  ];
});

const renaming = ref(false);
const renameInput = ref<HTMLInputElement>();
async function startRename() {
  renaming.value = true;
  await nextTick();
  renameInput.value?.select();
}
function finishRename(commit: boolean) {
  const title = renameInput.value?.value.trim();
  renaming.value = false;
  // An empty name lets a page's title follow its first heading again.
  if (commit && title !== undefined && title !== props.node.title) emit("rename", props.node.id, title);
}

function onAction(id: string) {
  if (id === "page" || id === "folder") emit("add", props.node.id, id);
  else if (id === "rename") void startRename();
  else if (id === "star") emit("star", props.node.id, !props.node.starred);
  else if (id === "remove") emit("remove", props.node.id);
  else if (id === "up" || id === "down" || id === "out") emit("move", props.node.id, id);
}

function activate() {
  if (isFolder.value) emit("toggle", props.node.id);
  else emit("open", props.node.id);
}
</script>

<template>
  <li class="tree-item" :data-kind="node.kind">
    <div class="tree-row" :data-id="node.id" :style="{ '--level': level }">
      <button
        v-if="kids.length || isFolder"
        type="button"
        class="icon-button disclosure"
        :aria-expanded="open"
        :aria-controls="`children-${node.id}`"
        :aria-label="`${open ? 'Collapse' : 'Expand'} ${node.title}`"
        @click="emit('toggle', node.id)"
      >
        <Icon name="chevron" />
      </button>
      <span v-else class="disclosure-spacer" />
      <input
        v-if="renaming"
        ref="renameInput"
        class="tree-rename"
        :value="node.title"
        :aria-label="`Rename ${node.title}`"
        enterkeyhint="done"
        @keydown.enter.prevent="finishRename(true)"
        @keydown.esc.prevent="finishRename(false)"
        @blur="finishRename(true)"
      />
      <button
        v-else
        type="button"
        class="tree-link page-link"
        :data-page="node.id"
        :aria-current="node.id === currentId ? 'page' : undefined"
        :aria-expanded="isFolder ? open : undefined"
        @click="activate"
      >
        <Icon :name="isFolder ? 'folder' : 'page'" />
        <span class="tree-title">{{ node.title || "Untitled" }}</span>
      </button>
      <span class="tree-actions">
        <button
          type="button"
          class="icon-button add-child"
          :aria-label="`New page inside ${node.title}`"
          @click="emit('add', node.id, 'page')"
        >
          <Icon name="plus" />
        </button>
        <ActionMenu :label="`Actions for ${node.title}`" :items="actions" @select="onAction" />
      </span>
    </div>
    <!-- Kept in the DOM while collapsed, so the disclosure's aria-controls resolves. -->
    <ul v-if="kids.length" v-show="open" :id="`children-${node.id}`" class="tree-children">
      <TreeNode
        v-for="child in kids"
        :key="child.id"
        :node="child"
        :level="level + 1"
        :current-id="currentId"
        :children="children"
        :is-expanded="isExpanded"
        @open="(id) => emit('open', id)"
        @toggle="(id) => emit('toggle', id)"
        @add="(id, kind) => emit('add', id, kind)"
        @rename="(id, title) => emit('rename', id, title)"
        @star="(id, starred) => emit('star', id, starred)"
        @remove="(id) => emit('remove', id)"
        @move="(id, step) => emit('move', id, step)"
      />
    </ul>
  </li>
</template>
