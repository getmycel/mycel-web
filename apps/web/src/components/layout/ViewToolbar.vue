<script setup lang="ts">
/** View-mode toolbar with a roving tabindex where native focusgroup is absent. */
import { useTemplateRef } from "vue";
import { useRovingToolbar } from "../../composables/useRovingToolbar";
import type { ViewMode } from "../../types";

const mode = defineModel<ViewMode>({ required: true });
const bar = useTemplateRef<HTMLElement>("bar");

const modes = [
  { value: "edit", label: "Edit" },
  { value: "split", label: "Split" },
  { value: "preview", label: "Preview" },
] as const satisfies readonly { value: ViewMode; label: string }[];

useRovingToolbar(bar);
</script>

<template>
  <div
    ref="bar"
    class="modes flex gap-0.5 rounded-lg border border-line p-0.5"
    role="toolbar"
    aria-label="View mode"
    aria-controls="workspace"
    v-bind="{ focusgroup: 'toolbar wrap' }"
  >
    <button
      v-for="m in modes"
      :key="m.value"
      type="button"
      class="min-h-target min-w-target rounded-md border border-transparent px-3 py-1 text-inherit hover:border-line aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-on-accent focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
      :aria-pressed="mode === m.value"
      @click="mode = m.value"
    >
      {{ m.label }}
    </button>
  </div>
</template>
