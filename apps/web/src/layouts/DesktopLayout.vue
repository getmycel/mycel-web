<script setup lang="ts">
/**
 * Desktop and tablet chrome: the app bar, the notice bars, and the sidebar
 * beside the workspace. In a window narrower than the shell breakpoint the
 * sidebar stacks above the workspace instead.
 */
const props = defineProps<{ sidebarOpen: boolean }>();
</script>

<template>
  <slot name="header" />
  <!-- One grid row for the notice bars (empty when there's nothing to say). -->
  <div class="app-notices"><slot name="notices" /></div>
  <div
    class="shell grid min-h-0 grid-cols-1 shell:grid-rows-1"
    :class="
      props.sidebarOpen
        ? 'grid-rows-[auto_minmax(0,1fr)] shell:grid-cols-[16rem_minmax(0,1fr)]'
        : 'grid-rows-[minmax(0,1fr)] shell:grid-cols-[minmax(0,1fr)]'
    "
    :data-sidebar="props.sidebarOpen ? 'open' : 'closed'"
  >
    <slot name="sidebar" />
    <slot />
  </div>
</template>
