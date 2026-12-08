/**
 * Whether the preview follows the editor's scroll in Editor and preview
 * mode (the preview strip's Follow toggle), remembered per browser
 * (`mycel:preview-follow`, "0" off). On by default; one value for every pane.
 */
import { type ShallowRef, shallowRef, watch } from "vue";

const STORAGE_KEY = "mycel:preview-follow";

function load(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

function save(on: boolean) {
  try {
    if (on) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, "0");
  } catch {
    // Not remembering the choice is fine.
  }
}

let shared: ShallowRef<boolean> | undefined;

/** The shared "preview follows the editor's scroll" flag. */
export function usePreviewFollow(): ShallowRef<boolean> {
  if (!shared) {
    shared = shallowRef(load());
    watch(shared, save);
  }
  return shared;
}
