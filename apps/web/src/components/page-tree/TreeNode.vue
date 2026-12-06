<script setup lang="ts">
/**
 * One row of the sidebar's page tree, with its children below it. A
 * disclosure button expands it, the title opens the page (or toggles a
 * folder), and "+" and "⋯" act on it. Everything stays in the Tab order: a
 * navigation list with disclosures, not an ARIA tree widget.
 *
 * Shared state and actions come from Sidebar via injection, so recursive
 * children don't forward the same seven events through every level.
 */
import type { PageMeta } from "@mycel/store";
import { computed, inject, nextTick, ref, useTemplateRef } from "vue";
import { menuPoint, whenReleased } from "../../utils/menuPoint";
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";
import Icon from "../ui/Icon.vue";
import { PageTreeKey } from "./context";

const props = defineProps<{
  node: PageMeta;
  level: number;
}>();

const injectedTree = inject(PageTreeKey);
if (!injectedTree) throw new Error("TreeNode must be rendered inside Sidebar");
const tree = injectedTree;

const kids = computed(() => tree.children(props.node.id));
const open = computed(() => tree.isExpanded(props.node.id));
const isFolder = computed(() => props.node.kind === "folder");
const isCurrent = computed(() => tree.currentId.value === props.node.id);

const siblings = computed(() => tree.children(props.node.parentId));
const actions = computed<MenuItem[]>(() => {
  const index = siblings.value.findIndex((p) => p.id === props.node.id);
  return [
    { id: "page", label: "New page inside" },
    { id: "folder", label: "New folder inside" },
    { id: "rename", label: "Rename" },
    ...(isFolder.value ? [] : [{ id: "side", label: "Open to the side" }]),
    {
      id: "star",
      label: props.node.starred ? "Remove from starred" : "Add to starred",
    },
    ...(index > 0 ? [{ id: "up", label: "Move up" }] : []),
    ...(index >= 0 && index < siblings.value.length - 1
      ? [{ id: "down", label: "Move down" }]
      : []),
    ...(props.node.parentId
      ? [{ id: "out", label: "Move out of parent" }]
      : []),
    {
      id: "remove",
      label: isFolder.value ? "Delete folder" : "Delete page",
      danger: true,
    },
  ];
});

const menu = useTemplateRef<InstanceType<typeof ActionMenu>>("menu");
/** Right-click (or Shift+F10, the Menu key, a long press) on the row opens its "⋯" menu there. */
function onContextMenu(event: MouseEvent) {
  if (renaming.value) return;
  event.preventDefault();
  whenReleased(event, () => menu.value?.openAt(menuPoint(event)));
}

const renaming = ref(false);
const renameInput = useTemplateRef<HTMLInputElement>("renameInput");
async function startRename() {
  renaming.value = true;
  await nextTick();
  renameInput.value?.select();
}
function finishRename(commit: boolean) {
  const title = renameInput.value?.value.trim();
  renaming.value = false;
  // An empty name lets a page's title follow its first heading again.
  if (commit && title !== undefined && title !== props.node.title)
    tree.rename(props.node.id, title);
}

function onAction(id: string) {
  if (id === "page" || id === "folder") tree.add(props.node.id, id);
  else if (id === "rename") void startRename();
  else if (id === "side") tree.openToSide(props.node.id);
  else if (id === "star") tree.star(props.node.id, !props.node.starred);
  else if (id === "remove") tree.remove(props.node.id);
  else if (id === "up" || id === "down" || id === "out")
    tree.moveStep(props.node.id, id);
}

function activate(event: MouseEvent) {
  // Ctrl/⌘-click opens the page beside this one, like "Open to the side".
  if (!isFolder.value && (event.ctrlKey || event.metaKey)) {
    tree.openToSide(props.node.id);
    return;
  }
  if (isFolder.value) tree.toggle(props.node.id);
  else if (isCurrent.value) tree.toggle(props.node.id);
  else tree.open(props.node.id);
}
</script>

<template>
  <li class="tree-item" :data-kind="node.kind">
    <div
      class="tree-row flex items-center gap-0.5 rounded-md ps-[calc(var(--level,0)*1rem)]"
      :data-id="node.id"
      :style="{ '--level': level }"
      @contextmenu="onContextMenu"
    >
      <input
        v-if="renaming"
        ref="renameInput"
        class="tree-rename min-w-0 flex-1 rounded-md border border-accent bg-surface px-1.5 py-0.5 text-ink"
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
        class="tree-link page-link flex min-w-0 flex-1 items-center gap-2 rounded-md px-0.5 py-1 text-start"
        :data-page="node.id"
        :aria-current="isCurrent ? 'page' : undefined"
        :aria-expanded="isFolder ? open : undefined"
        @click="activate"
      >
        <Icon :name="isFolder ? 'folder' : 'page'" />
        <span class="tree-title truncate">{{ node.title || "Untitled" }}</span>
      </button>
      <span class="tree-actions flex gap-px">
        <!--
        <button
          type="button"
          class="icon-button add-child"
          :aria-label="`New page inside ${node.title}`"
          @click="tree.add(node.id, 'page')"
        >
          <Icon name="plus" />
        </button>
        -->
        <button
          v-if="kids.length || isFolder"
          type="button"
          class="icon-button disclosure w-6"
          :aria-expanded="open"
          :aria-controls="`children-${node.id}`"
          :aria-label="`${open ? 'Collapse' : 'Expand'} ${node.title}`"
          @click="tree.toggle(node.id)"
        >
          <Icon name="chevron" />
        </button>
        <!--<span v-else class="disclosure-spacer w-0 shrink-0" /> -->
        <ActionMenu
          ref="menu"
          :label="`Actions for ${node.title}`"
          :items="actions"
          @select="onAction"
        />
      </span>
    </div>
    <!-- Kept in the DOM while collapsed, so the disclosure's aria-controls resolves. -->
    <ul
      v-if="kids.length"
      v-show="open"
      :id="`children-${node.id}`"
      class="tree-children"
    >
      <TreeNode
        v-for="child in kids"
        :key="child.id"
        :node="child"
        :level="level + 1"
      />
    </ul>
  </li>
</template>
