/**
 * Ask the user for files with the browser's file chooser. Uses a detached
 * `<input type="file">`, which every target webview supports (the File
 * System Access pickers are Chromium-only). Call it from a user action
 * (click, Enter): browsers refuse to open the chooser otherwise.
 */
import { isTauriMobile } from "../connect";

/**
 * Whether a folder can be picked. Not in the Android/iOS app, where Tauri's
 * file chooser crashes the app on a folder request (see `isTauriMobile`):
 * hide "folder" actions when this is false.
 */
export const canPickFolders = (): boolean => !isTauriMobile();

export function pickFiles({
  accept = "",
  multiple = false,
  directory = false,
}: { accept?: string; multiple?: boolean; directory?: boolean } = {}): Promise<File[]> {
  if (directory && !canPickFolders()) return Promise.resolve([]);
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    // Folder selection: standardized as `webkitdirectory`, supported everywhere.
    input.webkitdirectory = directory;
    input.addEventListener("change", () => resolve(Array.from(input.files ?? [])), { once: true });
    input.addEventListener("cancel", () => resolve([]), { once: true });
    input.click();
  });
}
