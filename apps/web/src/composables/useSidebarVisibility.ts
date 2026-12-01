/**
 * Sidebar visibility: remembered per viewer, toggled by the app bar button or
 * Ctrl/⌘+Alt+B. (Ctrl+B is bold in the editor; Ctrl+\ splits the view.) The
 * state lives at the app root because both the header and the sidebar need it.
 */
import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";

const SIDEBAR = "mycel:sidebar";

export interface SidebarVisibility {
  open: Ref<boolean>;
  toggle(): void;
}

function load(): boolean {
  try {
    return localStorage.getItem(SIDEBAR) !== "closed";
  } catch {
    return true;
  }
}

export function useSidebarVisibility(): SidebarVisibility {
  const open = ref(load());

  function toggle() {
    open.value = !open.value;
    try {
      localStorage.setItem(SIDEBAR, open.value ? "open" : "closed");
    } catch {}
  }

  function onKeydown(event: KeyboardEvent) {
    // By physical key: Option+B is "∫" on macOS, so `key` wouldn't match.
    if ((event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey && event.code === "KeyB") {
      event.preventDefault();
      toggle();
    }
  }

  onMounted(() => window.addEventListener("keydown", onKeydown));
  onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));

  return { open, toggle };
}
