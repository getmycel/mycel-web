<script setup lang="ts">
/**
 * Desktop and tablet chrome: the app bar, the notice bars, and the sidebar
 * beside the workspace (its width dragged from its edge and remembered).
 * In a window narrower than the shell breakpoint the sidebar stacks above
 * the workspace instead.
 */
import ResizeHandle from "../components/ui/ResizeHandle.vue";
import { useStoredWidth } from "../composables/useStoredWidth";

const props = defineProps<{ sidebarOpen: boolean }>();

const sidebar = useStoredWidth("mycel:sidebar-width", 256, 180, 480);
</script>

<template>
  <slot name="header" />
  <!-- One grid row for the notice bars (empty when there's nothing to say). -->
  <div class="app-notices"><slot name="notices" /></div>
  <div
    class="shell relative grid min-h-0 grid-cols-1 shell:grid-rows-1"
    :class="
      props.sidebarOpen
        ? 'grid-rows-[auto_minmax(0,1fr)] shell:grid-cols-[var(--sidebar-width)_minmax(0,1fr)]'
        : 'grid-rows-[minmax(0,1fr)] shell:grid-cols-[minmax(0,1fr)]'
    "
    :style="{ '--sidebar-width': `${sidebar.width.value}px` }"
    :data-sidebar="props.sidebarOpen ? 'open' : 'closed'"
  >
    <slot name="sidebar" />
    <slot />
    <!-- The sidebar's edge: a zero-width box at its width holds the handle. -->
    <div
      v-if="props.sidebarOpen"
      class="pointer-events-none absolute inset-y-0 w-0 max-shell:hidden"
      :style="{ insetInlineStart: `${sidebar.width.value}px` }"
    >
      <ResizeHandle class="pointer-events-auto" :size="sidebar" label="Resize the sidebar" controls="sidebar" />
    </div>
  </div>
</template>
