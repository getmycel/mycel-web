/**
 * Preview zoom: "fit" (pages fill the pane, up to a comfortable width) or a
 * fixed scale of the pages' natural size. Buttons and Ctrl/⌘ +, −, 0 step
 * through common levels; Ctrl/⌘ + wheel (and trackpad pinch) zooms smoothly
 * around the pointer. The choice is remembered per viewer.
 */
import { computed, nextTick, shallowRef, watch, type ComputedRef, type ShallowRef } from "vue";

/** CSS pixels per Typst point. */
export const PX_PER_PT = 96 / 72;

const LEVELS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const MIN = 0.25;
const MAX = 4;
const STORAGE_KEY = "mycel.previewZoom";

export interface PreviewZoom {
  /** The scale of the pages' natural size, or `null` to fit the pane. */
  zoom: Readonly<ShallowRef<number | null>>;
  /** "Fit" or a percentage, for the toolbar. */
  label: ComputedRef<string>;
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
}

function load(): number | null {
  try {
    const value = Number(localStorage.getItem(STORAGE_KEY));
    return value >= MIN && value <= MAX ? value : null;
  } catch {
    return null;
  }
}

function save(zoom: number | null) {
  try {
    if (zoom === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, String(zoom));
  } catch {
    // Not remembering the zoom is fine.
  }
}

const clamp = (value: number) => Math.min(MAX, Math.max(MIN, value));

export function usePreviewZoom(pane: Readonly<ShallowRef<HTMLElement | null>>): PreviewZoom {
  const zoom = shallowRef<number | null>(load());
  const label = computed(() => (zoom.value === null ? "Fit" : `${Math.round(zoom.value * 100)}%`));

  /** The scale pages are shown at now: measured from the first page when fitting. */
  function currentScale(): number {
    if (zoom.value !== null) return zoom.value;
    const svg = pane.value?.querySelector<SVGSVGElement>(".page svg");
    const width = svg?.viewBox.baseVal.width;
    if (!svg || !width) return 1;
    return svg.getBoundingClientRect().width / (width * PX_PER_PT);
  }

  /**
   * Change the zoom keeping the document point under `anchor` (client
   * coordinates; the pane's centre by default) where it is.
   */
  async function set(next: number | null, anchor?: { x: number; y: number }) {
    const el = pane.value;
    const before = currentScale();
    zoom.value = next;
    save(next);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ax = (anchor?.x ?? rect.left + rect.width / 2) - rect.left;
    const ay = (anchor?.y ?? rect.top + rect.height / 2) - rect.top;
    const docX = el.scrollLeft + ax;
    const docY = el.scrollTop + ay;
    await nextTick();
    const ratio = currentScale() / before;
    el.scrollLeft = docX * ratio - ax;
    el.scrollTop = docY * ratio - ay;
  }

  function step(direction: 1 | -1) {
    const scale = currentScale();
    const next =
      direction > 0
        ? LEVELS.find((level) => level > scale + 0.005)
        : LEVELS.findLast((level) => level < scale - 0.005);
    void set(next ?? (direction > 0 ? MAX : MIN));
  }

  function onWheel(event: WheelEvent) {
    if (!event.ctrlKey && !event.metaKey) return;
    // Otherwise the browser zooms the whole app.
    event.preventDefault();
    // Wheel notches give ±100 or so, trackpad pinches small deltas.
    const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 33 : event.deltaY;
    void set(clamp(currentScale() * Math.exp(-delta * 0.002)), { x: event.clientX, y: event.clientY });
  }

  function onKeydown(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key === "+" || event.key === "=") step(1);
    else if (event.key === "-") step(-1);
    else if (event.key === "0") void set(null);
    else return;
    event.preventDefault();
  }

  watch(
    pane,
    (el, _old, onCleanup) => {
      if (!el) return;
      el.addEventListener("wheel", onWheel, { passive: false });
      el.addEventListener("keydown", onKeydown);
      onCleanup(() => {
        el.removeEventListener("wheel", onWheel);
        el.removeEventListener("keydown", onKeydown);
      });
    },
    { immediate: true },
  );

  return {
    zoom,
    label,
    zoomIn: () => step(1),
    zoomOut: () => step(-1),
    fit: () => void set(null),
  };
}
