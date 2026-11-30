<script setup lang="ts">
/**
 * The sidebar: new page / folder / from template, then Starred, Recent and
 * the page tree. Expanded tree nodes are remembered per viewer; the
 * containers of the open page are always expanded.
 */
import type { PageMeta } from "@mycel/store";
import { computed, ref, watch } from "vue";
import Icon from "./Icon.vue";
import TreeNode from "./TreeNode.vue";

const props = defineProps<{
  pages: readonly PageMeta[];
  currentId: string | undefined;
  /** Containers of the open page, outermost first. */
  path: readonly PageMeta[];
}>();
const emit = defineEmits<{
  open: [id: string];
  add: [parentId: string | null, kind: "page" | "folder"];
  fromTemplate: [];
  rename: [id: string, title: string];
  star: [id: string, starred: boolean];
  remove: [id: string];
}>();

const EXPANDED = "mycel:expanded";
function loadExpanded(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(EXPANDED) ?? "[]"));
  } catch {
    return new Set();
  }
}
const expanded = ref(loadExpanded());
function saveExpanded() {
  try {
    localStorage.setItem(EXPANDED, JSON.stringify([...expanded.value]));
  } catch {}
}
function toggle(id: string) {
  const next = new Set(expanded.value);
  if (!next.delete(id)) next.add(id);
  expanded.value = next;
  saveExpanded();
}
// Reveal the open page: expand everything that contains it.
watch(
  () => props.path.map((p) => p.id),
  (ids) => {
    if (ids.every((id) => expanded.value.has(id))) return;
    expanded.value = new Set([...expanded.value, ...ids]);
    saveExpanded();
  },
  { immediate: true },
);
const isExpanded = (id: string) => expanded.value.has(id);

/** Children by parent, in order (recomputed when the page list changes). */
const byParent = computed(() => {
  const map = new Map<string | null, PageMeta[]>();
  for (const p of props.pages) {
    const list = map.get(p.parentId) ?? [];
    list.push(p);
    map.set(p.parentId, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  return map;
});
const children = (id: string | null) => byParent.value.get(id) ?? [];
const starred = computed(() =>
  props.pages.filter((p) => p.starred).sort((a, b) => a.title.localeCompare(b.title)),
);
const recent = computed(() =>
  props.pages
    .filter((p) => p.kind === "page")
    .slice(0, 5),
);

function onAdd(parentId: string | null, kind: "page" | "folder") {
  // Show the new item: open its container.
  if (parentId && !expanded.value.has(parentId)) toggle(parentId);
  emit("add", parentId, kind);
}
</script>

<template>
  <div class="sidebar-actions">
    <button type="button" class="side-button new-page" @click="onAdd(null, 'page')">
      <Icon name="plus" /> New page
    </button>
    <button type="button" class="side-button new-folder" @click="onAdd(null, 'folder')">
      <Icon name="folder" /> New folder
    </button>
    <button type="button" class="side-button gallery-button" @click="emit('fromTemplate')">
      <Icon name="template" /> From template
    </button>
  </div>

  <section v-if="starred.length" class="side-section" aria-labelledby="starred-heading">
    <h2 id="starred-heading" class="side-heading">Starred</h2>
    <ul class="flat-list">
      <li v-for="p in starred" :key="p.id">
        <button
          type="button"
          class="tree-link"
          :aria-current="p.id === currentId ? 'page' : undefined"
          @click="emit('open', p.id)"
        >
          <Icon :name="p.kind === 'folder' ? 'folder' : 'page'" />
          <span class="tree-title">{{ p.title || "Untitled" }}</span>
        </button>
      </li>
    </ul>
  </section>

  <section v-if="recent.length > 1" class="side-section" aria-labelledby="recent-heading">
    <h2 id="recent-heading" class="side-heading">Recent</h2>
    <ul class="flat-list">
      <li v-for="p in recent" :key="p.id">
        <button
          type="button"
          class="tree-link recent-link"
          :aria-current="p.id === currentId ? 'page' : undefined"
          @click="emit('open', p.id)"
        >
          <Icon name="page" />
          <span class="tree-title">{{ p.title || "Untitled" }}</span>
        </button>
      </li>
    </ul>
  </section>

  <section class="side-section" aria-labelledby="pages-heading">
    <h2 id="pages-heading" class="side-heading">Pages</h2>
    <ul class="tree">
      <TreeNode
        v-for="node in children(null)"
        :key="node.id"
        :node="node"
        :level="0"
        :current-id="currentId"
        :children="children"
        :is-expanded="isExpanded"
        @open="(id) => emit('open', id)"
        @toggle="toggle"
        @add="onAdd"
        @rename="(id, title) => emit('rename', id, title)"
        @star="(id, starred) => emit('star', id, starred)"
        @remove="(id) => emit('remove', id)"
      />
    </ul>
  </section>
</template>
