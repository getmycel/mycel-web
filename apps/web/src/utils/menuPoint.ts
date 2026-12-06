/**
 * Where a `contextmenu` event should open a menu: the pointer, or for the
 * keyboard (Shift+F10, the Menu key: no pointer type, or no coordinates)
 * the bottom-left of the element.
 */
export function menuPoint(event: MouseEvent): { x: number; y: number } {
  const keyboard = ("pointerType" in event && (event as PointerEvent).pointerType === "") || (event.clientX === 0 && event.clientY === 0);
  if (!keyboard) return { x: event.clientX, y: event.clientY };
  const box = (event.target as Element | null)?.getBoundingClientRect();
  return box ? { x: box.left + 8, y: box.bottom } : { x: 8, y: 8 };
}
