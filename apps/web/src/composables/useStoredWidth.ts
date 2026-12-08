/**
 * A width in pixels that the user can drag (the sidebar, the document rail),
 * kept within limits and remembered per device in `localStorage` (a
 * convenience: without storage it simply starts at the default).
 */
import { shallowRef, type ShallowRef } from "vue";

export interface StoredWidth {
  width: ShallowRef<number>;
  min: number;
  max: number;
  initial: number;
  /** Keep `width` within the limits. */
  clamp(value: number): number;
  /** Remember the current width (after a drag or key press ends). */
  save(): void;
}

export function useStoredWidth(key: string, initial: number, min: number, max: number): StoredWidth {
  const clamp = (value: number) => Math.round(Math.min(max, Math.max(min, value)));
  let stored = initial;
  try {
    const value = Number(localStorage.getItem(key));
    if (Number.isFinite(value) && value > 0) stored = clamp(value);
  } catch {}
  const width = shallowRef(stored);
  function save() {
    try {
      localStorage.setItem(key, String(width.value));
    } catch {}
  }
  return { width, min, max, initial, clamp, save };
}
