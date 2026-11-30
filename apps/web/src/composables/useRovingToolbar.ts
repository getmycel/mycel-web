/**
 * Arrow-key navigation inside a `role="toolbar"`: a roving tabindex where
 * the native `focusgroup` attribute isn't supported (it is set on the
 * element too, so supporting browsers use it). Follows the element when it
 * is rendered conditionally.
 */
import { watch, type ShallowRef } from "vue";

export function useRovingToolbar(bar: Readonly<ShallowRef<HTMLElement | null>>): void {
  if ("focusGroup" in HTMLElement.prototype) return;
  watch(
    bar,
    (el, _old, onCleanup) => {
      if (!el) return;
      const items = () => [...el.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
      const resetTabs = (current?: EventTarget | null) => {
        const list = items();
        const active = list.find((b) => b === current) ?? list[0];
        for (const b of list) b.tabIndex = b === active ? 0 : -1;
      };
      const onFocusIn = ({ target }: FocusEvent) => resetTabs(target);
      const onKeydown = (event: KeyboardEvent) => {
        const list = items();
        const index = list.indexOf(document.activeElement as HTMLButtonElement);
        if (index < 0) return;
        const rtl = getComputedStyle(el).direction === "rtl";
        const steps: Record<string, number> = {
          ArrowRight: rtl ? -1 : 1,
          ArrowLeft: rtl ? 1 : -1,
        };
        let next: number | undefined;
        if (event.key in steps) next = (index + steps[event.key] + list.length) % list.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = list.length - 1;
        if (next === undefined) return;
        event.preventDefault();
        list[next].focus();
      };
      resetTabs();
      el.addEventListener("focusin", onFocusIn);
      el.addEventListener("keydown", onKeydown);
      onCleanup(() => {
        el.removeEventListener("focusin", onFocusIn);
        el.removeEventListener("keydown", onKeydown);
      });
    },
    { immediate: true, flush: "post" },
  );
}
