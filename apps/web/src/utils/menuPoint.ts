/**
 * Where a `contextmenu` event should open a menu: the pointer, or for the
 * keyboard (Shift+F10, the Menu key: no pointer type, or no coordinates)
 * the bottom-left of the element.
 */
/**
 * Runs `open` once the right button that sent `contextmenu` is released.
 * Linux (WebKitGTK, Chromium) and macOS send `contextmenu` on the press; a
 * popover opened then is light-dismissed by the release, which ends a click
 * that began outside it. Keyboard opens and release-time events run at once.
 */
export function whenReleased(event: MouseEvent, open: () => void) {
  if (!(event.buttons & 2)) {
    open();
    return;
  }
  const done = () => {
    removeEventListener("pointerup", done, true);
    removeEventListener("pointercancel", done, true);
    // After the browser's own pointerup handling (light dismiss) has run.
    setTimeout(open);
  };
  addEventListener("pointerup", done, true);
  addEventListener("pointercancel", done, true);
}

export function menuPoint(event: MouseEvent): { x: number; y: number } {
  const keyboard = ("pointerType" in event && (event as PointerEvent).pointerType === "") || (event.clientX === 0 && event.clientY === 0);
  if (!keyboard) return { x: event.clientX, y: event.clientY };
  const box = (event.target as Element | null)?.getBoundingClientRect();
  return box ? { x: box.left + 8, y: box.bottom } : { x: 8, y: 8 };
}
