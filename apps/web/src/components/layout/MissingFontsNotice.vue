<script setup lang="ts">
/**
 * Tells the user that the open page names fonts no loaded font provides
 * (Typst falls back to another font), with a way to add them: the Library's
 * Fonts tab. Dismissed per set of families for the session.
 */
import { computed, ref } from "vue";

const props = defineProps<{
  /** Font families the focused page names that no loaded font provides. */
  missing: readonly string[];
}>();
const emit = defineEmits<{ addFont: [] }>();

const dismissed = ref(new Set<string>());
const shown = computed(() => props.missing.filter((family) => !dismissed.value.has(family)));

function dismiss() {
  dismissed.value = new Set([...dismissed.value, ...shown.value]);
}
</script>

<template>
  <div
    v-if="shown.length"
    class="missing-fonts flex flex-wrap items-center gap-3 border-b border-line bg-canvas px-4 py-2 text-sm"
    role="status"
  >
    <span class="min-w-0 flex-1">
      This page uses {{ shown.length === 1 ? "a font" : "fonts" }} Mycel doesn't have:
      <strong>{{ shown.join(", ") }}</strong>. A fallback is shown instead.
    </span>
    <button
      type="button"
      class="add-font min-h-target cursor-pointer rounded-md border-0 bg-accent px-3 text-on-accent [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      @click="emit('addFont')"
    >
      Add font…
    </button>
    <button
      type="button"
      class="dismiss-fonts min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      @click="dismiss"
    >
      Dismiss
    </button>
  </div>
</template>
