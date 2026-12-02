/**
 * Whether the contents panel is shown, remembered per user (`mycel:contents`
 * in localStorage). One value for the whole app, so every pane follows it.
 */
import { type ShallowRef, shallowRef, watch } from "vue";

const STORAGE_KEY = "mycel:contents";

function load(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

function save(shown: boolean) {
  try {
    if (shown) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, "0");
  } catch {
    // Not remembering the choice is fine.
  }
}

let shared: ShallowRef<boolean> | undefined;

/** The shared "show the contents panel" flag; shown by default. */
export function useContentsPreference(): ShallowRef<boolean> {
  if (!shared) {
    shared = shallowRef(load());
    watch(shared, save);
  }
  return shared;
}
