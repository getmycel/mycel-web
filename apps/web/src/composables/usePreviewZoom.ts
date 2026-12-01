/**
 * Preview zoom: "fit" (pages fill the pane, up to a comfortable width) or a
 * fixed scale of the pages' natural size. Input and levels come from
 * `useZoom`. The choice is remembered per viewer.
 */
import { computed, shallowRef, type ShallowRef } from "vue";
import { loadZoom, saveZoom, stepZoom, useZoomInput, zoomAround, type ZoomControls } from "./useZoom";

/** CSS pixels per Typst point. */
export const PX_PER_PT = 96 / 72;

const MIN = 0.25;
const MAX = 4;
const STORAGE_KEY = "mycel.previewZoom";

export interface PreviewZoom extends ZoomControls {
  /** The scale of the pages' natural size, or `null` to fit the pane. */
  zoom: Readonly<ShallowRef<number | null>>;
}

const clamp = (value: number) => Math.min(MAX, Math.max(MIN, value));

export function usePreviewZoom(pane: Readonly<ShallowRef<HTMLElement | null>>): PreviewZoom {
  const zoom = shallowRef<number | null>(loadZoom(STORAGE_KEY, MIN, MAX));
  const label = computed(() => (zoom.value === null ? "Fit" : `${Math.round(zoom.value * 100)}%`));

  /** The scale pages are shown at now: measured from the first page when fitting. */
  function currentScale(): number {
    if (zoom.value !== null) return zoom.value;
    const svg = pane.value?.querySelector<SVGSVGElement>(".page svg");
    const width = svg?.viewBox.baseVal.width;
    if (!svg || !width) return 1;
    return svg.getBoundingClientRect().width / (width * PX_PER_PT);
  }

  function set(next: number | null, anchor?: { x: number; y: number }) {
    void zoomAround(
      pane.value,
      currentScale,
      () => {
        zoom.value = next;
        saveZoom(STORAGE_KEY, next);
      },
      anchor,
    );
  }

  const step = (direction: 1 | -1) => set(stepZoom(currentScale(), direction, direction > 0 ? MAX : MIN));

  useZoomInput(pane, {
    pinch: (factor, anchor) => set(clamp(currentScale() * factor), anchor),
    step,
    reset: () => set(null),
  });

  return {
    zoom,
    label,
    resetHint: "Fit to the pane",
    zoomIn: () => step(1),
    zoomOut: () => step(-1),
    reset: () => set(null),
  };
}
