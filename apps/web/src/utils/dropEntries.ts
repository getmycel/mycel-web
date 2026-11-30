/**
 * Files dropped from the desktop, folders included, as import entries.
 * Folders are walked with the File and Directory Entries API
 * (`webkitGetAsEntry`, supported by every target browser).
 */
import type { ImportEntry } from "./projectFiles";

/** Whether a drag carries files (not text or a page from the tree). */
export function draggingFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") ?? false;
}

/**
 * The dropped files. Call it from the `drop` handler itself: the items are
 * only readable during the event, so their entries are taken right away.
 */
export function entriesFromDrop(data: DataTransfer): Promise<ImportEntry[]> {
  const roots = Array.from(data.items)
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry() ?? item.getAsFile());
  return Promise.all(roots.map((root) => (root instanceof File ? [fileEntry(root, root.name)] : walk(root)))).then(
    (lists) => lists.flat(),
  );
}

function fileEntry(file: File, path: string): ImportEntry {
  return { path, size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) };
}

async function walk(entry: FileSystemEntry | null): Promise<ImportEntry[]> {
  if (!entry) return [];
  // fullPath is "/folder/file.typ" relative to the drop.
  const path = entry.fullPath.replace(/^\/+/, "");
  if (isFile(entry)) {
    const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject));
    return [fileEntry(file, path)];
  }
  if (!isDirectory(entry)) return [];
  const reader = entry.createReader();
  const children: FileSystemEntry[] = [];
  // readEntries returns the listing in batches until an empty one.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    children.push(...batch);
  }
  return (await Promise.all(children.map(walk))).flat();
}

const isFile = (entry: FileSystemEntry): entry is FileSystemFileEntry => entry.isFile;
const isDirectory = (entry: FileSystemEntry): entry is FileSystemDirectoryEntry => entry.isDirectory;
