<script setup lang="ts">
/**
 * The draggable divider between two editor panes: a focusable separator
 * (arrow keys move it, Home/End to the limits, Enter or a double click back
 * to halves). The model is the first pane's share of the width.
 */
import { shallowRef, useTemplateRef } from "vue";
import { MAX_RATIO, MIN_RATIO, clampRatio } from "../../composables/useSplitLayout";

const ratio = defineModel<number>({ required: true });
const emit = defineEmits<{
  /** A drag or key press finished moving it (time to remember the position). */
  commit: [];
}>();

const handle = useTemplateRef<HTMLElement>("handle");
const dragging = shallowRef(false);

/** The share of the panes' width left of `clientX`. */
function ratioAt(clientX: number): number | undefined {
  const container = handle.value?.parentElement;
  const rect = container?.getBoundingClientRect();
  if (!rect?.width) return undefined;
  return clampRatio((clientX - rect.left) / rect.width);
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  handle.value?.setPointerCapture(event.pointerId);
  dragging.value = true;
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value) return;
  const next = ratioAt(event.clientX);
  if (next !== undefined) ratio.value = next;
}

function onPointerUp(event: PointerEvent) {
  if (!dragging.value) return;
  dragging.value = false;
  handle.value?.releasePointerCapture(event.pointerId);
  emit("commit");
}

/** Capture lost without a pointerup (a dialog opened, the window changed): keep where it is. */
function onLostCapture() {
  if (!dragging.value) return;
  dragging.value = false;
  emit("commit");
}

function set(next: number) {
  ratio.value = clampRatio(next);
  emit("commit");
}

function onKeydown(event: KeyboardEvent) {
  const step = event.shiftKey ? 0.1 : 0.02;
  // Right-to-left layouts mirror the panes, so the arrows swap.
  const rtl = getComputedStyle(handle.value ?? document.body).direction === "rtl";
  const sign = rtl ? -1 : 1;
  if (event.key === "ArrowLeft") set(ratio.value - step * sign);
  else if (event.key === "ArrowRight") set(ratio.value + step * sign);
  else if (event.key === "Home") set(MIN_RATIO);
  else if (event.key === "End") set(MAX_RATIO);
  else if (event.key === "Enter") set(0.5);
  else return;
  event.preventDefault();
}
</script>

<template>
  <!-- A focusable separator is a widget: arrow keys move it. -->
  <div
    ref="handle"
    class="split-divider relative w-1.5 cursor-col-resize touch-none bg-line hover:bg-accent focus-visible:bg-accent focus-visible:outline-none max-shell:hidden"
    :class="dragging ? 'bg-accent' : ''"
    role="separator"
    tabindex="0"
    aria-orientation="vertical"
    aria-label="Resize the panes"
    aria-controls="workspace"
    :aria-valuenow="Math.round(ratio * 100)"
    :aria-valuemin="Math.round(MIN_RATIO * 100)"
    :aria-valuemax="Math.round(MAX_RATIO * 100)"
    :aria-valuetext="`Left pane ${Math.round(ratio * 100)}%`"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @lostpointercapture="onLostCapture"
    @dblclick="set(0.5)"
    @keydown="onKeydown"
  >
    <!-- A wider hit area than the visible line. -->
    <span class="absolute inset-y-0 -inset-x-1.5" aria-hidden="true" />
  </div>
</template>
