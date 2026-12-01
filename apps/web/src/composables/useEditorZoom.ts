/**
 * Editor zoom: a scale of the document column, 100% by default. It scales
 * the column's width with its text, so while the pane has room lines still
 * break where they do in the preview; a narrower pane rewraps them. Input
 * and levels come from `useZoom`; the choice is remembered per viewer.
 */
import { computed, shallowRef, type ShallowRef } from "vue";
import { loadZoom, saveZoom, stepZoom, useZoomInput, zoomAround, type ZoomControls } from "./useZoom";

const MIN = 0.5;
const MAX = 3;
const STORAGE_KEY = "mycel.editorZoom";

export interface EditorZoom extends ZoomControls {
  /** The document column's scale; 1 is the template's size. */
  zoom: Readonly<ShallowRef<number>>;
}

const clamp = (value: number) => Math.min(MAX, Math.max(MIN, value));

export function useEditorZoom(pane: Readonly<ShallowRef<HTMLElement | null>>): EditorZoom {
  const zoom = shallowRef(loadZoom(STORAGE_KEY, MIN, MAX) ?? 1);
  const label = computed(() => `${Math.round(zoom.value * 100)}%`);

  function set(next: number, anchor?: { x: number; y: number }) {
    void zoomAround(
      pane.value,
      () => zoom.value,
      () => {
        zoom.value = next;
        saveZoom(STORAGE_KEY, next === 1 ? null : next);
      },
      anchor,
    );
  }

  const step = (direction: 1 | -1) => set(stepZoom(zoom.value, direction, direction > 0 ? MAX : MIN));

  useZoomInput(pane, {
    pinch: (factor, anchor) => set(clamp(zoom.value * factor), anchor),
    step,
    reset: () => set(1),
  });

  return {
    zoom,
    label,
    resetHint: "Reset to 100%",
    zoomIn: () => step(1),
    zoomOut: () => step(-1),
    reset: () => set(1),
  };
}
