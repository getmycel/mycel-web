/**
 * Short-lived messages shown over the app ("Exported PDF", "Saved main.typ",
 * errors). Screen readers already hear them through the announcer, so the
 * toasts are only the visible half. Each one goes away after `duration` ms
 * (twice as long for errors), or when tapped.
 */
import { onScopeDispose, shallowRef, type ShallowRef } from "vue";

export interface Toast {
  id: number;
  text: string;
  error: boolean;
}

export interface Toasts {
  list: Readonly<ShallowRef<readonly Toast[]>>;
  show(text: string): void;
  dismiss(id: number): void;
}

/** Most toasts on screen at once; the oldest goes first. */
const MAX = 3;
const isError = (text: string) => /^(couldn't|can't|not saved|nothing to)|wasn't allowed/i.test(text);

export function useToasts(duration = 5000): Toasts {
  const list = shallowRef<readonly Toast[]>([]);
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let next = 0;

  function dismiss(id: number) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    list.value = list.value.filter((toast) => toast.id !== id);
  }

  function show(text: string) {
    const toast: Toast = { id: next++, text, error: isError(text) };
    // The same message again (e.g. saving twice) restarts it instead of stacking.
    const same = list.value.find((t) => t.text === text);
    if (same) dismiss(same.id);
    const kept = list.value.slice(-(MAX - 1));
    for (const old of list.value) if (!kept.includes(old)) dismiss(old.id);
    list.value = [...kept, toast];
    timers.set(toast.id, setTimeout(() => dismiss(toast.id), toast.error ? duration * 2 : duration));
  }

  onScopeDispose(() => {
    for (const timer of timers.values()) clearTimeout(timer);
  });
  return { list, show, dismiss };
}
