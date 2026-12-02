/**
 * Which chrome the app uses: the phone layout (one pane, pages in a drawer)
 * or the desktop one (sidebar beside the workspace, split view).
 *
 * Chosen once per load, by device rather than by window width: the panes own
 * the editor and the engine worker, and switching layouts remounts them, so
 * resizing a desktop window must not flip it. A desktop window narrower than
 * the shell breakpoint keeps the desktop layout's own narrow arrangement.
 * `?layout=mobile|desktop` overrides the choice (for testing).
 */
export type LayoutKind = "mobile" | "desktop";

/** A phone: a touch screen narrower than the shell breakpoint (50rem). */
const PHONE = "(pointer: coarse) and (max-width: 49.99rem)";

export function layoutKind(): LayoutKind {
  const forced = new URLSearchParams(location.search).get("layout");
  if (forced === "mobile" || forced === "desktop") return forced;
  return typeof matchMedia === "function" && matchMedia(PHONE).matches ? "mobile" : "desktop";
}
