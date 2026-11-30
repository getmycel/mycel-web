<script setup lang="ts">
/** The preview's zoom controls: out, the current level (resets to fit), in. */
import { useTemplateRef } from "vue";
import { useRovingToolbar } from "../../composables/useRovingToolbar";
import type { PreviewZoom } from "../../composables/usePreviewZoom";

const props = defineProps<{ zoom: PreviewZoom }>();

const bar = useTemplateRef<HTMLElement>("bar");
useRovingToolbar(bar);

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
</script>

<template>
  <div
    ref="bar"
    role="toolbar"
    aria-label="Zoom"
    v-bind="{ focusgroup: 'toolbar' }"
    class="zoom-bar sticky top-0 z-10 flex items-center gap-0.5 self-end rounded-md border border-line bg-surface p-0.5 shadow-sm"
    @click.stop
  >
    <button type="button" class="icon-button min-h-target min-w-target" aria-label="Zoom out" :title="`Zoom out (${mod}−)`" @click="props.zoom.zoomOut()">−</button>
    <button
      type="button"
      class="icon-button min-h-target w-auto! min-w-target px-1.5! text-sm tabular-nums"
      :aria-label="`Zoom ${props.zoom.label.value}; fit to the pane`"
      :title="`Fit to the pane (${mod}0)`"
      @click="props.zoom.fit()"
    >
      {{ props.zoom.label.value }}
    </button>
    <button type="button" class="icon-button min-h-target min-w-target" aria-label="Zoom in" :title="`Zoom in (${mod}+)`" @click="props.zoom.zoomIn()">+</button>
  </div>
</template>
