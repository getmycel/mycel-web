/**
 * Ask the user for files with the browser's file chooser. Uses a detached
 * `<input type="file">`, which every target webview supports (the File
 * System Access pickers are Chromium-only). Call it from a user action
 * (click, Enter): browsers refuse to open the chooser otherwise.
 */
export function pickFiles({
  accept = "",
  multiple = false,
  directory = false,
}: { accept?: string; multiple?: boolean; directory?: boolean } = {}): Promise<File[]> {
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
