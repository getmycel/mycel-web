<script setup lang="ts">
/** A zoom's controls in a pane strip: out, the current level (resets it), in. */
import { useTemplateRef } from "vue";
import { useRovingToolbar } from "../../composables/useRovingToolbar";
import type { ZoomControls } from "../../composables/useZoom";

const props = defineProps<{ zoom: ZoomControls; label: string }>();

const bar = useTemplateRef<HTMLElement>("bar");
useRovingToolbar(bar);

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
</script>

<template>
  <div
    ref="bar"
    role="toolbar"
    :aria-label="props.label"
    v-bind="{ focusgroup: 'toolbar' }"
    class="zoom-bar flex shrink-0 items-center gap-0.5"
    @click.stop
  >
    <button type="button" class="icon-button min-h-target min-w-target" aria-label="Zoom out" :title="`Zoom out (${mod}−)`" @click="props.zoom.zoomOut()">−</button>
    <button
      type="button"
      class="icon-button min-h-target w-auto! min-w-target px-1.5! text-sm tabular-nums"
      :aria-label="`Zoom ${props.zoom.label.value}; ${props.zoom.resetHint.toLowerCase()}`"
      :title="`${props.zoom.resetHint} (${mod}0)`"
      @click="props.zoom.reset()"
    >
      {{ props.zoom.label.value }}
    </button>
    <button type="button" class="icon-button min-h-target min-w-target" aria-label="Zoom in" :title="`Zoom in (${mod}+)`" @click="props.zoom.zoomIn()">+</button>
  </div>
</template>
