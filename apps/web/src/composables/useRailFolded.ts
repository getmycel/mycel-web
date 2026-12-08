/**
 * Whether the document rail is folded away, remembered per browser
 * (`mycel:files-rail`, the key from when it held only files; "1" folded, "0" open). One value for the whole app,
 * so every pane follows it. Until the user chooses, the rail is open beside
 * the editor and folded on phones, where it sits above the page and would
 * push the text down.
 */
import { type ShallowRef, shallowRef, watch } from "vue";

const STORAGE_KEY = "mycel:files-rail";

function load(foldedByDefault: boolean): boolean {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === null ? foldedByDefault : stored === "1";
  } catch {
    return foldedByDefault;
  }
}

function save(folded: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, folded ? "1" : "0");
  } catch {
    // Not remembering the choice is fine.
  }
}

let shared: ShallowRef<boolean> | undefined;

/** The shared "document rail is folded" flag. The first caller's default applies (the layout is fixed per load). */
export function useRailFolded(foldedByDefault: boolean): ShallowRef<boolean> {
  if (!shared) {
    shared = shallowRef(load(foldedByDefault));
    // Only a change is stored, so a default stays a default.
    watch(shared, save);
  }
  return shared;
}
