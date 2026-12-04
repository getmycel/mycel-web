<script setup lang="ts">
/**
 * Tells the user a newer Mycel is available (desktop app), with Update and
 * Later. While it downloads and installs, the buttons give way to the progress.
 */
import { computed } from "vue";
import type { UpdatePhase } from "../../composables/useAppUpdate";

const { version, phase } = defineProps<{
  /** The new version, e.g. `0.2.0`. */
  version: string;
  phase: UpdatePhase;
}>();
const emit = defineEmits<{ update: []; later: [] }>();

const busy = computed(() => phase !== "available");
const text = computed(() => {
  if (phase === "downloading") return `Downloading Mycel ${version}…`;
  if (phase === "installing") return `Installing Mycel ${version}; Mycel will restart.`;
  return `Mycel ${version} is available.`;
});
</script>

<template>
  <div class="update-notice flex flex-wrap items-center gap-3 border-b border-line bg-canvas px-4 py-2 text-sm" role="status">
    <span class="min-w-0 flex-1">{{ text }}</span>
    <template v-if="!busy">
      <button
        type="button"
        class="install-update min-h-target cursor-pointer rounded-md border-0 bg-accent px-3 text-on-accent [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        @click="emit('update')"
      >
        Update and restart
      </button>
      <button
        type="button"
        class="later-update min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        @click="emit('later')"
      >
        Later
      </button>
    </template>
  </div>
</template>
