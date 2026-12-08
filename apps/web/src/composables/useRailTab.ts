/**
 * The document rail's chosen tab, remembered per browser (`mycel:rail-tab`).
 * One value for the whole app, so every pane follows it. Contents comes
 * first; someone who had hidden the old contents column (`mycel:contents`
 * "0") starts on Files instead.
 */
import { type ShallowRef, shallowRef, watch } from "vue";

export type RailTab = "contents" | "files";

const STORAGE_KEY = "mycel:rail-tab";
/** The old contents column's "hidden" flag, read once for the default. */
const OLD_CONTENTS_KEY = "mycel:contents";

function load(): RailTab {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "contents" || stored === "files") return stored;
    return localStorage.getItem(OLD_CONTENTS_KEY) === "0" ? "files" : "contents";
  } catch {
    return "contents";
  }
}

function save(tab: RailTab) {
  try {
    localStorage.setItem(STORAGE_KEY, tab);
  } catch {
    // Not remembering the choice is fine.
  }
}

let shared: ShallowRef<RailTab> | undefined;

/** The shared rail tab. */
export function useRailTab(): ShallowRef<RailTab> {
  if (!shared) {
    shared = shallowRef(load());
    // Only a change is stored, so a default stays a default.
    watch(shared, save);
  }
  return shared;
}
