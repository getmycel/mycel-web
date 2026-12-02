<script setup lang="ts">
/**
 * Asks about the oldest host a page tried to fetch from without permission:
 * allow it for the workspace (pages recompile and the fetch is retried), or
 * not now (for this session).
 */
import { computed, inject } from "vue";
import { WorkspaceContextKey } from "../pane/context";

const context = inject(WorkspaceContextKey);
if (!context) throw new Error("BlockedHostPrompt must be rendered inside the app's workspace context");
const { plugins } = context;

const host = computed(() => plugins.pendingHosts.value[0]);
</script>

<template>
  <!-- Always one element: the app's grid has a row for it. -->
  <div class="blocked-host-slot">
  <div
    v-if="host"
    class="blocked-host flex flex-wrap items-center gap-3 border-b border-line bg-canvas px-4 py-2 text-sm"
    role="alert"
  >
    <span class="min-w-0 flex-1">
      A page wants to fetch data from <strong class="font-mono">{{ host }}</strong>. Allow it for this workspace?
    </span>
    <button
      type="button"
      class="allow-host min-h-target cursor-pointer rounded-md border-0 bg-accent px-3 text-on-accent [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      @click="plugins.allowHost(host)"
    >
      Allow
    </button>
    <button
      type="button"
      class="dismiss-host min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      @click="plugins.dismissHost(host)"
    >
      Not now
    </button>
  </div>
  </div>
</template>
