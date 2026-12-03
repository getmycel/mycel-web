/**
 * Local folders in the browser, through the File System Access API
 * (Chromium only): pick a folder, keep its handle in IndexedDB across
 * reloads, scan it for Typst projects, and read and write its files.
 */
import { type ScannedFile, type ScannedProject, isTypst, projectsIn, resolveIn, SCAN_DEPTH, SCAN_FILES, skipped } from "./folderScan";

/** The parts of the File System Access API used here (not in TypeScript's DOM lib yet). */
interface PermissionHandle {
  queryPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
}
type DirectoryHandle = FileSystemDirectoryHandle &
  PermissionHandle & { values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle> };
declare global {
  interface Window {
    showDirectoryPicker?(options?: { id?: string; mode?: "read" | "readwrite" }): Promise<DirectoryHandle>;
  }
}

/** Whether this browser can open local folders. */
export const canUseFolders = () => typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

const DB = "mycel-folders";
const STORE = "handles";

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("couldn't open the folder list"));
  });
}

async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("folder list request failed"));
    });
  } finally {
    db.close();
  }
}

/** Keep folder `id`'s handle (`null` forgets it). */
export const storeHandle = (id: string, handle: DirectoryHandle | null) =>
  handle
    ? transact("readwrite", (store) => store.put(handle, id)).then(() => undefined)
    : transact("readwrite", (store) => store.delete(id));

/** Folder `id`'s handle, if it is kept. */
export const loadHandle = (id: string) =>
  transact<DirectoryHandle | undefined>("readonly", (store) => store.get(id) as IDBRequest<DirectoryHandle | undefined>);

/** Ask for a folder; `null` when cancelled. */
export async function pickDirectory(): Promise<DirectoryHandle | null> {
  try {
    return (await window.showDirectoryPicker?.({ id: "mycel-folder", mode: "readwrite" })) ?? null;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

/**
 * Whether Mycel may read and write `handle`'s files. With `ask`, the browser
 * asks the user (only within a click or key press).
 */
export async function hasAccess(handle: DirectoryHandle, ask = false): Promise<boolean> {
  if ((await handle.queryPermission({ mode: "readwrite" })) === "granted") return true;
  return ask && (await handle.requestPermission({ mode: "readwrite" })) === "granted";
}

async function walk(dir: DirectoryHandle, prefix: string, depth: number, mains: string[], loose: ScannedFile[]) {
  const children: (FileSystemDirectoryHandle | FileSystemFileHandle)[] = [];
  for await (const child of dir.values()) children.push(child);
  children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (children.some((child) => child.kind === "file" && child.name === "main.typ")) {
    mains.push(`${prefix}main.typ`);
    return;
  }
  for (const child of children) {
    if (mains.length + loose.length >= SCAN_FILES) break;
    if (skipped(child.name)) continue;
    if (child.kind === "directory" && depth < SCAN_DEPTH) {
      // An unreadable folder is skipped, not fatal.
      await walk(child as DirectoryHandle, `${prefix}${child.name}/`, depth + 1, mains, loose).catch(() => undefined);
    } else if (child.kind === "file" && isTypst(child.name)) {
      const file = child as FileSystemFileHandle;
      loose.push({ rel: `${prefix}${child.name}`, text: async () => (await file.getFile()).text() });
    }
  }
}

/** The Typst projects in `handle`'s folder. */
export async function scanDirectory(handle: DirectoryHandle): Promise<ScannedProject[]> {
  const mains: string[] = [];
  const loose: ScannedFile[] = [];
  await walk(handle, "", 0, mains, loose);
  return projectsIn(handle.name, mains, loose);
}

/** The file handle at `rel` (`/` separators) under `root`; with `create`, made with its folders. */
async function fileAt(root: DirectoryHandle, rel: string, create = false): Promise<FileSystemFileHandle> {
  const resolved = resolveIn("", rel);
  if (!resolved) throw new Error(`not a path inside the folder: ${rel}`);
  const parts = resolved.split("/");
  const name = parts.pop()!;
  let dir: FileSystemDirectoryHandle = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
  return dir.getFileHandle(name, { create });
}

/** A file under `root`: its bytes and when it was last modified; `undefined` if it isn't there. */
export async function readFileAt(
  root: DirectoryHandle,
  rel: string,
): Promise<{ data: Uint8Array<ArrayBuffer>; modified: number } | undefined> {
  try {
    const file = await (await fileAt(root, rel)).getFile();
    return { data: new Uint8Array(await file.arrayBuffer()), modified: file.lastModified };
  } catch (error) {
    if (error instanceof DOMException && (error.name === "NotFoundError" || error.name === "TypeMismatchError")) return undefined;
    throw error;
  }
}

/** Write `data` to `rel` under `root` (creating folders); returns the file's new modification time. */
export async function writeFileAt(root: DirectoryHandle, rel: string, data: Uint8Array<ArrayBuffer>): Promise<number> {
  const handle = await fileAt(root, rel, true);
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
  return (await handle.getFile()).lastModified;
}

export type { DirectoryHandle };
