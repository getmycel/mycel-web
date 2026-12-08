<script setup lang="ts">
/**
 * The editor strip's `Blocks | Typst` switch: the pane's document as blocks,
 * or as its Typst source. Two pressed-state buttons in a toolbar (the view
 * modes' pattern); Ctrl/⌘+Alt+S does the same from anywhere.
 */
import { useTemplateRef } from "vue";
import { useRovingToolbar } from "../../composables/useRovingToolbar";

const source = defineModel<boolean>({ required: true });
const bar = useTemplateRef<HTMLElement>("bar");
useRovingToolbar(bar);

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const keys = mac ? "⌘⌥S" : "Ctrl+Alt+S";
const options = [
  { value: false, key: "blocks", label: "Blocks", title: `Edit as blocks (${keys})` },
  { value: true, key: "typst", label: "Typst", title: `Edit the Typst source (${keys})` },
] as const;
</script>

<template>
  <div
    ref="bar"
    class="source-switch flex shrink-0 gap-0.5 rounded-md border border-line p-px"
    role="toolbar"
    aria-label="Edit as"
    aria-keyshortcuts="Control+Alt+S Meta+Alt+S"
    v-bind="{ focusgroup: 'toolbar' }"
  >
    <button
      v-for="o in options"
      :key="o.key"
      type="button"
      class="min-h-target cursor-pointer rounded border-0 bg-transparent px-2 text-xs text-muted [font-family:inherit] hover:text-ink aria-pressed:bg-ink/12 aria-pressed:font-medium aria-pressed:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
      :data-value="o.key"
      :aria-pressed="source === o.value"
      :title="o.title"
      @click="source = o.value"
    >
      {{ o.label }}
    </button>
  </div>
</template>
