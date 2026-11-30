/**
 * The app's one polite live region. Only messages worth hearing go here
 * (errors, finished exports, tree moves, going offline); routine progress
 * such as "Compiled in 6 ms" stays in the visible status line, which is not
 * a live region, so screen readers aren't told about every keystroke.
 */
import { onScopeDispose, readonly, shallowRef, type Ref } from "vue";

export interface Announcer {
  /** The current announcement, for the root's visually hidden `role="status"`. */
  message: Readonly<Ref<string>>;
  announce(text: string): void;
}

/** Create the announcer; the root renders `message` once. */
export function useAnnouncer(): Announcer {
  const message = shallowRef("");
  let timer: ReturnType<typeof setTimeout> | undefined;

  function announce(text: string) {
    // Clear first, so the same text twice (two moves) is announced twice,
    // and wait a moment so it doesn't collide with speech for the action.
    message.value = "";
    clearTimeout(timer);
    timer = setTimeout(() => (message.value = text), 100);
  }

  onScopeDispose(() => clearTimeout(timer));
  return { message: readonly(message), announce };
}
