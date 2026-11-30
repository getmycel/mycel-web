/**
 * Files dropped where nothing takes them would make the browser open the
 * file in place of the app. Drop targets (the sidebar, the editor) handle
 * their drops first; everywhere else a file drop is refused.
 */
import { onBeforeUnmount, onMounted } from "vue";
import { draggingFiles } from "../utils/dropEntries";

/** Where file drops are handled by someone else: the editor takes images. */
const TARGETS = ".tiptap, #sidebar";

export function useFileDropGuard(): void {
  function onDragOver(event: DragEvent) {
    if (event.defaultPrevented || !draggingFiles(event) || !event.dataTransfer) return;
    // Cancelling dragover lets the drop event fire (then cancelled below);
    // "none" shows the not-allowed cursor outside the targets.
    event.preventDefault();
    const target = event.target instanceof Element ? event.target.closest(TARGETS) : null;
    event.dataTransfer.dropEffect = target ? "copy" : "none";
  }
  function onDrop(event: DragEvent) {
    if (draggingFiles(event)) event.preventDefault();
  }
  onMounted(() => {
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("drop", onDrop);
  });
}
