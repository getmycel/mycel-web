/** Whether the browser reports a network connection, kept current. */
import { onScopeDispose, readonly, shallowRef, type Ref } from "vue";

/**
 * `navigator.onLine`, updated on `online`/`offline` events. `true` only means
 * there is a network, not that a server answers; `false` is reliable.
 */
export function useOnline(): Readonly<Ref<boolean>> {
  const online = shallowRef(navigator.onLine);
  const update = () => (online.value = navigator.onLine);
  addEventListener("online", update);
  addEventListener("offline", update);
  onScopeDispose(() => {
    removeEventListener("online", update);
    removeEventListener("offline", update);
  });
  return readonly(online);
}
