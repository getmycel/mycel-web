/**
 * What the preview and editor zooms share: the zoom levels, remembering the
 * choice per viewer, the toolbar's controls and the input that drives them
 * (Ctrl/⌘ +, −, 0 while the pane has focus; Ctrl/⌘ + wheel and trackpad
 * pinch over the pane, around the pointer).
 */
import { nextTick, watch, type ComputedRef, type ShallowRef } from "vue";

export const ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** The controls a {@link ZoomBar} shows. */
export interface ZoomControls {
  /** The current level for the toolbar ("Fit", "125%"). */
  label: ComputedRef<string>;
  /** What the reset button does, for its name and tooltip ("Fit to the pane"). */
  resetHint: string;
  zoomIn(): void;
  zoomOut(): void;
  reset(): void;
}

export function loadZoom(key: string, min: number, max: number): number | null {
  try {
    const value = Number(localStorage.getItem(key));
    return value >= min && value <= max ? value : null;
  } catch {
    return null;
  }
}

/** Remembers `zoom` under `key`; `null` (the default level) forgets it. */
export function saveZoom(key: string, zoom: number | null) {
  try {
    if (zoom === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(zoom));
  } catch {
    // Not remembering the zoom is fine.
  }
}

/** The next level up or down from `scale`, or `bound` past the last one. */
export function stepZoom(scale: number, direction: 1 | -1, bound: number): number {
  const next =
    direction > 0
      ? ZOOM_LEVELS.find((level) => level > scale + 0.005)
      : ZOOM_LEVELS.findLast((level) => level < scale - 0.005);
  return next ?? bound;
}

/**
 * Runs `apply` (which changes the zoom), then scrolls `el` so the content
 * under `anchor` (client coordinates; the pane's centre by default) stays put.
 * `scale` reads the scale shown now.
 */
export async function zoomAround(
  el: HTMLElement | null,
  scale: () => number,
  apply: () => void,
  anchor?: { x: number; y: number },
) {
  const before = scale();
  apply();
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const ax = (anchor?.x ?? rect.left + rect.width / 2) - rect.left;
  const ay = (anchor?.y ?? rect.top + rect.height / 2) - rect.top;
  const docX = el.scrollLeft + ax;
  const docY = el.scrollTop + ay;
  await nextTick();
  const ratio = scale() / before;
  el.scrollLeft = docX * ratio - ax;
  el.scrollTop = docY * ratio - ay;
}

/** Wheel and key input on `pane`: `pinch` gets a factor and the pointer, `step` ±1, `reset` Ctrl/⌘ 0. */
export function useZoomInput(
  pane: Readonly<ShallowRef<HTMLElement | null>>,
  input: {
    pinch(factor: number, anchor: { x: number; y: number }): void;
    step(direction: 1 | -1): void;
    reset(): void;
  },
) {
  function onWheel(event: WheelEvent) {
    if (!event.ctrlKey && !event.metaKey) return;
    // Otherwise the browser zooms the whole app.
    event.preventDefault();
    // Wheel notches give ±100 or so, trackpad pinches small deltas.
    const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 33 : event.deltaY;
    input.pinch(Math.exp(-delta * 0.002), { x: event.clientX, y: event.clientY });
  }

  function onKeydown(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key === "+" || event.key === "=") input.step(1);
    else if (event.key === "-") input.step(-1);
    else if (event.key === "0") input.reset();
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
}
