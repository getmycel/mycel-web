/**
 * The editor panes on screen: one, or two side by side (like split editors
 * in VS Code). Owns which panes exist, which one has focus, each pane's view
 * mode and the divider's position; the panes own their pages. The layout and
 * the pages in it are remembered per viewer, so a reload brings them back.
 */
import { workspaceKey } from "../workspace-choice";
import { computed, shallowRef, type ComputedRef, type ShallowRef } from "vue";
import { embedded } from "../embed";
import type { ViewMode } from "../types";

const STORAGE_KEY = workspaceKey("mycel:layout");
/** The divider stays between these fractions of the width. */
export const MIN_RATIO = 0.2;
export const MAX_RATIO = 0.8;

export interface PaneSlot {
  /** Stable while the pane exists (engine and DOM ids derive from it). */
  key: number;
  mode: ViewMode;
}

/** What is remembered: the panes left to right, with the page each showed. */
export interface SavedLayout {
  panes: { page: string | null; mode: ViewMode }[];
  focused: number;
  ratio: number;
}

export interface SplitLayout {
  panes: Readonly<ShallowRef<readonly PaneSlot[]>>;
  focusedKey: Readonly<ShallowRef<number>>;
  /** The first pane's share of the width while split. */
  ratio: ShallowRef<number>;
  split: ComputedRef<boolean>;
  focused: ComputedRef<PaneSlot>;
  /** The pages the last session left open, left to right. */
  saved: SavedLayout | null;
  focus(key: number): void;
  setMode(key: number, mode: ViewMode): void;
  /** Add the second pane (after the focused one's mode); returns its key, or the existing other pane's. */
  openSecond(): number;
  /** Remove a pane; the other one takes the focus. The last pane stays. */
  close(key: number): void;
  /** Remember the layout with these pages (by pane key). */
  save(pages: ReadonlyMap<number, string | undefined>): void;
}

const isMode = (value: unknown): value is ViewMode => value === "split" || value === "edit" || value === "preview";
export const clampRatio = (value: number) => Math.min(MAX_RATIO, Math.max(MIN_RATIO, value));

function load(): SavedLayout | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return null;
    const { panes, focused, ratio } = raw as Partial<SavedLayout>;
    if (!Array.isArray(panes) || !panes.length) return null;
    return {
      panes: panes.slice(0, 2).map((p) => ({
        page: typeof p?.page === "string" ? p.page : null,
        mode: isMode(p?.mode) ? p.mode : "split",
      })),
      focused: focused === 1 && panes.length > 1 ? 1 : 0,
      ratio: typeof ratio === "number" && Number.isFinite(ratio) ? clampRatio(ratio) : 0.5,
    };
  } catch {
    return null;
  }
}

export function useSplitLayout(): SplitLayout {
  // The embed shares this origin's storage when framed by a site on the same
  // domain: it starts with one pane and never restores the normal app's.
  const saved = embedded ? null : load();
  const initial = saved?.panes ?? [{ page: null, mode: "split" as const }];
  const panes = shallowRef<readonly PaneSlot[]>(initial.map((pane, key) => ({ key, mode: pane.mode })));
  const focusedKey = shallowRef(
    Math.min(initial.length - 1, Math.max(0, saved?.focused ?? 0)),
  );
  const ratio = shallowRef(saved?.ratio ?? 0.5);
  let nextKey = initial.length;

  const split = computed(() => panes.value.length > 1);
  const focused = computed(() => panes.value.find((p) => p.key === focusedKey.value) ?? (panes.value[0] as PaneSlot));

  function focus(key: number) {
    if (panes.value.some((p) => p.key === key)) focusedKey.value = key;
  }

  function setMode(key: number, mode: ViewMode) {
    panes.value = panes.value.map((p) => (p.key === key ? { ...p, mode } : p));
  }

  function openSecond(): number {
    const other = panes.value.find((p) => p.key !== focusedKey.value);
    if (other) return other.key;
    const key = nextKey++;
    panes.value = [...panes.value, { key, mode: focused.value.mode }];
    return key;
  }

  function close(key: number) {
    if (panes.value.length < 2) return;
    panes.value = panes.value.filter((p) => p.key !== key);
    if (focusedKey.value === key) focusedKey.value = (panes.value[0] as PaneSlot).key;
  }

  function save(pages: ReadonlyMap<number, string | undefined>) {
    const layout: SavedLayout = {
      panes: panes.value.map((p) => ({ page: pages.get(p.key) ?? null, mode: p.mode })),
      focused: Math.max(0, panes.value.findIndex((p) => p.key === focusedKey.value)),
      ratio: ratio.value,
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
    } catch {}
  }

  return { panes, focusedKey, ratio, split, focused, saved, focus, setMode, openSecond, close, save };
}
