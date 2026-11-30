<script setup lang="ts">
/** The shell's sidebar slot: brand, visibility and the page tree. */
import type { PageMeta } from "@mycel/store";
import Sidebar from "./Sidebar.vue";

const props = defineProps<{
  visible: boolean;
  pages: readonly PageMeta[];
  currentId: string | undefined;
  path: readonly PageMeta[];
}>();
const emit = defineEmits<{
  open: [id: string];
  add: [parentId: string | null, kind: "page" | "folder"];
  fromTemplate: [];
  rename: [id: string, title: string];
  star: [id: string, starred: boolean];
  remove: [id: string];
  move: [id: string, parentId: string | null, beforeId: string | undefined];
}>();
</script>

<template>
  <nav
    v-show="props.visible"
    id="sidebar"
    class="sidebar flex min-h-0 max-h-[40dvh] flex-col gap-3 overflow-auto border-b border-line bg-canvas px-2 py-3 shell:max-h-none shell:border-b-0 shell:border-e"
    aria-label="Pages"
  >
    <strong class="brand px-2 text-[1.05rem] text-accent">Mycel</strong>
    <Sidebar
      :pages="props.pages"
      :current-id="props.currentId"
      :path="props.path"
      @open="(id) => emit('open', id)"
      @add="(parentId, kind) => emit('add', parentId, kind)"
      @from-template="emit('fromTemplate')"
      @rename="(id, title) => emit('rename', id, title)"
      @star="(id, starred) => emit('star', id, starred)"
      @remove="(id) => emit('remove', id)"
      @move="(id, parentId, beforeId) => emit('move', id, parentId, beforeId)"
    />
  </nav>
</template>
