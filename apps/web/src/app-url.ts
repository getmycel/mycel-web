/**
 * Where the app's own files are (`fonts/`, the font store). The normal web
 * and Tauri builds live at the origin's root. The relocatable embed build
 * (`vite build --mode embed`, shipped inside the OpenCloud app) can be served
 * from any folder, e.g. `/assets/apps/mycel/editor/`: there, the root is the
 * folder above the built chunks in `assets/`. This works in the engine worker
 * too, where relative URLs would resolve against the worker script.
 */
const UP = "../"; // Not a literal in `new URL(…)`: Vite would treat it as an asset to bundle.

const root: string =
  import.meta.env.MODE === "embed" ? new URL(UP, import.meta.url).href : new URL("/", location.href).href;

/** The URL of the app's file `path` (relative, like `fonts/store/index.json`). */
export function appUrl(path: string): string {
  return new URL(path, root).href;
}
