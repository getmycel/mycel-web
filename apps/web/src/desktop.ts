/**
 * The desktop app's own commands and events (`apps/desktop-mobile/src-tauri`):
 * `.typ` files linked to pages, native save dialogs, the menu bar and the
 * window title. Loaded only in the Tauri desktop app (see `useDesktop`).
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

const header = (value: string | number) => encodeURIComponent(String(value));

function invokeBytes<T>(command: string, data: Uint8Array, headers: Record<string, string | number>) {
  const encoded = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, header(v)]));
  return invoke<T>(command, data, { headers: encoded });
}

/** A `.typ` file opened from disk (dialog, command line, file manager). */
export interface OpenedFile {
  /** Absolute path; the page linked to it is found by this. */
  path: string;
  /** The file name without `.typ`. */
  title: string;
  source: string;
  /** Files next to it that the document refers to, relative to its folder. */
  files: string[];
  /** A `.mycel` file: `source` and `files` are empty; unpack `openedBytes(path)`. */
  bundle: boolean;
  /** A `.docx` or Markdown file: `source` and `files` are empty; convert `openedBytes(path)`. */
  convert: boolean;
}

/** A page's link to a file. */
export interface FileLink {
  path: string;
  /** The page's Typst source as last read from or written to the file. */
  saved: string;
}

export type SaveOutcome = "saved" | "changed";

/**
 * Pick a `.typ` file; `null` when cancelled. Opened files join the native
 * Open Recent list, except with `forImport` (a copy, nothing is linked).
 */
export const openDialog = (forImport = false) => invoke<OpenedFile | null>("file_open_dialog", { forImport });

/** Files opened from outside since the last call. */
export const takeOpened = () => invoke<OpenedFile[]>("file_take_opened");

/** A file next to opened file `path` (`rel` relative to its folder). */
export const readOpenedFile = (path: string, rel: string) =>
  invokeBytes<ArrayBuffer>("file_read", new Uint8Array(), { path, rel }).then((data) => new Uint8Array(data));

export const getLink = (pageId: string) => invoke<FileLink | null>("link_get", { pageId });

/** The page linked to opened file `path`, and whether the file changed since Mycel last read or wrote it. */
export const findLink = (path: string) =>
  invoke<{ pageId: string; changed: boolean } | null>("link_find", { path });

/** How a linked file compares with what Mycel last read or wrote. */
export type DiskState = "same" | "changed" | "missing";

/** How page `pageId`'s file compares with what Mycel last read or wrote; `null` when the page isn't linked. */
export const checkLink = (pageId: string) => invoke<DiskState | null>("link_check", { pageId });

/**
 * Keep Mycel's version over the file's changed content: the file as it is now counts as
 * known (so the next save overwrites it without asking) and the page shows as unsaved.
 */
export const keepLink = (pageId: string) => invoke<void>("link_keep", { pageId });

/** Read the page's file again, for loading it into the page (then `linkOpened`). */
export const reloadLink = (pageId: string) => invoke<OpenedFile>("link_reload", { pageId });

/** Watch the files linked to these pages (those open in the panes) for outside changes; replaces the previous set. */
export const watchLinks = (pageIds: string[]) => invoke<void>("link_watch", { pageIds });

/** Call `handler` with the page whose linked file changed outside Mycel (or was deleted). */
export const onLinkedFileChanged = (handler: (pageId: string) => void) =>
  listen<{ pageId: string; state: DiskState }>("linked-file-changed", (event) => handler(event.payload.pageId));

/** Link a page to the opened file `path`; `saved` is its source right after the import. */
export const linkOpened = (pageId: string, path: string, saved: string) =>
  invoke<void>("link_opened", { pageId, path, saved });

/**
 * Write the page to its file; `changed` (nothing written) when the file
 * changed on disk, unless `force`. A `.mycel` link writes `bundle` (the zip)
 * and remembers `source`; a `.typ` link writes `source`.
 */
export function saveLinked(pageId: string, source: string, force: boolean, bundle?: Uint8Array) {
  const text = new TextEncoder().encode(source);
  const headers = { page: pageId, force: force ? 1 : 0 };
  if (!bundle) return invokeBytes<SaveOutcome>("file_save", text, headers);
  // The body: the source's length (4 bytes, little-endian), the source, the zip.
  const body = new Uint8Array(4 + text.length + bundle.length);
  new DataView(body.buffer).setUint32(0, text.length, true);
  body.set(text, 4);
  body.set(bundle, 4 + text.length);
  return invokeBytes<SaveOutcome>("file_save", body, { ...headers, format: "mycel" });
}

/** Rename a page's file to `name` (same folder and extension; never replaces a file). Returns the new path. */
export const renameLink = (pageId: string, name: string) => invoke<string>("link_rename", { pageId, name });

/** Forget a page's file link (the page stays, the file stays). */
export const removeLink = (pageId: string) => invoke<void>("link_remove", { pageId });

/** Show the folder holding `path` in the file manager. */
export const revealFile = (path: string) => invoke<void>("file_reveal", { path });

/** The bytes of a file opened this session (a `.mycel` to unpack). */
export const openedBytes = (path: string) =>
  invoke<ArrayBuffer>("file_opened_bytes", { path }).then((data) => new Uint8Array(data));

/** Which of `paths` don't exist next to the page's file. */
export const missingFiles = (pageId: string, paths: string[]) => invoke<string[]>("file_missing", { pageId, paths });

/** Write a page file next to its linked file unless one exists; returns whether it wrote. */
export const writeNewFile = (pageId: string, rel: string, data: Uint8Array) =>
  invokeBytes<boolean>("file_write_new", data, { page: pageId, rel });

/**
 * Write one of a linked page's files next to its linked file. `"changed"`:
 * the file changed on disk since Mycel last read or wrote it (or exists and
 * was never read); nothing was written, `force` overwrites it.
 */
export const saveProjectFile = (pageId: string, rel: string, data: Uint8Array, force = false) =>
  invokeBytes<SaveOutcome>("project_save_file", data, { page: pageId, rel, force: force ? 1 : 0 });

/** After loading a linked page from disk: its files `rels` are known as they are on disk now. */
export const noteProjectFiles = (pageId: string, rels: string[]) =>
  invoke<void>("project_note_files", { pageId, rels });

/** A Typst project found in a local folder. */
export interface FolderProject {
  /** The project's main `.typ` (absolute). */
  path: string;
  /** The same, relative to the folder. */
  rel: string;
  /** Its folder's name for a `main.typ`, else the file's name. */
  title: string;
}

/** Pick a folder with the native dialog; `null` when cancelled. */
export const pickFolder = () => invoke<string | null>("folder_pick_dialog");

/** The Typst projects in folder `path`. */
export const scanFolder = (path: string) => invoke<FolderProject[]>("folder_scan", { path });

/** Open a project's main `.typ` (from `scanFolder`), as the Open dialog would. */
export const openFolderProject = (path: string) => invoke<OpenedFile>("folder_open", { path });

/** Write a new file at `rel` under folder `dir` unless one exists; returns whether it wrote. */
export const writeNewInFolder = (dir: string, rel: string, data: Uint8Array) =>
  invokeBytes<boolean>("folder_write_new", data, { dir, rel });

/** Choose where to save a page and link it there; `null` when cancelled. */
export const saveAsDialog = (pageId: string, name: string) =>
  invoke<string | null>("file_save_as_dialog", { pageId, name });

/** Save bytes where the user chooses; the path, or `null` when cancelled. */
export const saveBytes = (name: string, data: Uint8Array) => invokeBytes<string | null>("file_save_bytes", data, { name });

export const setWindowTitle = (title: string) => getCurrentWindow().setTitle(title);

/** Ask before closing the window; resolving `false` (or rejecting) keeps it open. */
export const requestClose = () => getCurrentWindow().close();

/** Call `handler` with each chosen menu item's id; resolves to an unsubscribe function. */
export const onMenu = (handler: (id: string) => void) => listen<string>("menu", (event) => handler(event.payload));

/** Call `handler` when files are opened from outside (then `takeOpened`). */
export const onFilesOpened = (handler: () => void) => listen("files-opened", () => handler());

/** Call `handler` with each message the app wants shown (e.g. a recent file that no longer exists). */
export const onNotify = (handler: (text: string) => void) => listen<string>("notify", (event) => handler(event.payload));

/** Ask `handler` before the window closes; `false` keeps it open. */
export const onCloseRequested = (handler: () => boolean | Promise<boolean>) =>
  getCurrentWindow().onCloseRequested(async (event) => {
    if (!(await handler())) event.preventDefault();
  });

/** A newer version found by `checkUpdate`. */
export interface AvailableUpdate {
  version: string;
  /** Release notes from the update manifest. */
  notes: string | null;
}

/** Ask the update endpoint for a newer version; `null` when this is the latest. Rejects in unbundled builds. */
export const checkUpdate = () => invoke<AvailableUpdate | null>("update_check");

/** Download the update `checkUpdate` found (nothing is installed yet). */
export const downloadUpdate = () => invoke<void>("update_download");

/** Install the downloaded update and restart into it (Windows: the installer closes the app). */
export const installUpdate = () => invoke<void>("update_install");

/** Show the menu bar for good (remembered): Ctrl+M while it is hidden, or the app menu. */
export const showMenuBar = () => invoke<void>("menu_bar_show");

/** Alt alone: show a hidden menu bar for one use, or hide one shown that way. Resolves to whether it is peeking. */
export const peekMenuBar = () => invoke<boolean>("menu_bar_peek");

/** Hide a menu bar shown by Alt (a click in the page). */
export const endMenuBarPeek = () => invoke<void>("menu_bar_end_peek");
