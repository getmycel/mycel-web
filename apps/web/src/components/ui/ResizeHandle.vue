<script setup lang="ts">
/**
 * A draggable edge that sets the size of the column before it (the
 * sidebar, the document rail, the editor's share of a split pane). It sits on
 * its positioned parent's end edge. It is a focusable separator: arrow keys
 * move it (Shift for bigger steps), Home/End go to the limits, and Enter or
 * a double click restores the default.
 */
import { shallowRef, useTemplateRef } from "vue";
import type { StoredWidth } from "../../composables/useStoredWidth";

const props = withDefaults(
  defineProps<{
    size: StoredWidth;
    /** What it resizes, for screen readers ("Resize the sidebar"). */
    label: string;
    /** The id of the resized element. */
    controls?: string;
    /** How many of the size's units one pixel is (1: the size is in pixels). */
    unitsPerPixel?: () => number;
    /** One arrow-key step, in the size's units (Shift: four). */
    step?: number;
    /** How the value reads to screen readers. */
    valueText?: (value: number) => string;
  }>(),
  {
    controls: undefined,
    unitsPerPixel: () => 1,
    step: 16,
    valueText: (value: number) => `${value} pixels wide`,
  },
);

const handle = useTemplateRef<HTMLElement>("handle");
const dragging = shallowRef(false);
let startX = 0;
let startWidth = 0;
let perPixel = 1;

/** Right-to-left layouts mirror the columns, so movement swaps. */
const sign = () => (getComputedStyle(handle.value ?? document.body).direction === "rtl" ? -1 : 1);

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  handle.value?.setPointerCapture(event.pointerId);
  dragging.value = true;
  startX = event.clientX;
  startWidth = props.size.width.value;
  perPixel = props.unitsPerPixel();
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value) return;
  props.size.width.value = props.size.clamp(startWidth + (event.clientX - startX) * perPixel * sign());
}

function finish(event?: PointerEvent) {
  if (!dragging.value) return;
  dragging.value = false;
  if (event && handle.value?.hasPointerCapture(event.pointerId)) handle.value.releasePointerCapture(event.pointerId);
  props.size.save();
}

function set(value: number) {
  props.size.width.value = props.size.clamp(value);
  props.size.save();
}

function onKeydown(event: KeyboardEvent) {
  const step = (event.shiftKey ? props.step * 4 : props.step) * sign();
  const width = props.size.width.value;
  if (event.key === "ArrowLeft") set(width - step);
  else if (event.key === "ArrowRight") set(width + step);
  else if (event.key === "Home") set(props.size.min);
  else if (event.key === "End") set(props.size.max);
  else if (event.key === "Enter") set(props.size.initial);
  else return;
  event.preventDefault();
}
</script>

<template>
  <!-- A focusable separator is a widget: arrow keys move it. -->
  <div
    ref="handle"
    class="resize-handle absolute inset-y-0 -end-1 z-10 w-2 cursor-col-resize touch-none bg-transparent after:absolute after:inset-y-0 after:start-[3px] after:w-0.5 after:bg-transparent hover:after:bg-accent focus-visible:outline-none focus-visible:after:bg-accent"
    :class="dragging ? 'after:bg-accent!' : ''"
    role="separator"
    tabindex="0"
    aria-orientation="vertical"
    :aria-label="props.label"
    :aria-controls="props.controls"
    :aria-valuenow="props.size.width.value"
    :aria-valuemin="props.size.min"
    :aria-valuemax="props.size.max"
    :aria-valuetext="props.valueText(props.size.width.value)"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="finish"
    @pointercancel="finish"
    @lostpointercapture="finish()"
    @dblclick="set(props.size.initial)"
    @keydown="onKeydown"
  />
</template>
