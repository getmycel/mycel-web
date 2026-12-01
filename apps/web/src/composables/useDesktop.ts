/**
 * The desktop app's own integrations (`apps/desktop-mobile/src-tauri`): pages
 * linked to `.typ` files on disk, files opened from outside, the menu bar,
 * native save dialogs and the window title. Everything here is a no-op
 * outside the Tauri desktop app (`isTauriDesktop`): the web keeps downloads
 * and its own file choosers.
 *
 * The glue (`../desktop`) is loaded only on desktop, so the browser build
 * never fetches the Tauri API.
 */
import { computed, onBeforeUnmount, shallowRef, watch, watchEffect, type ComputedRef, type Ref } from "vue";
import { isTauriDesktop } from "../connect";
import type { ProjectFile } from "../protocol";
import { fileStem } from "../utils/projectFiles";
import type { DocumentSession } from "./useDocumentSession";
import type { PageFiles } from "./usePageFiles";
import type { WorkspaceState } from "./useWorkspace";

type Glue = typeof import("../desktop");
type OpenedFile = import("../desktop").OpenedFile;

/** A page's link to a `.typ` file, as the store keeps it. */
export interface LinkedFile {
  path: string;
  /** The page's source as last read from or written to the file. */
  saved: string;
}

export interface DesktopOptions {
  documents: DocumentSession;
  workspace: WorkspaceState;
  pageFiles: PageFiles;
  /** The last compile's source: what the page currently is. */
  source: Ref<string>;
  /** Serialize the open document as portable Typst (exactly what a save writes). */
  serialize(): Promise<string>;
  /** Run a menu item's command (the root maps ids to its actions). */
  command(id: string): void | Promise<void>;
  /** Show `text` in the status line and announce it. */
  notify(text: string): void;
}

export interface Desktop {
  /** Whether this is the Tauri desktop app (file links exist only there). */
  active: boolean;
  /** The open page's linked file, if it has one. */
  link: Ref<LinkedFile | undefined>;
  /** Whether the open page differs from its linked file. */
  dirty: ComputedRef<boolean>;
  /** Pick a `.typ` file with the native dialog and open (or switch to) it. */
  open(): Promise<void>;
  /** Pick a `.typ` file and copy it (with its files) into a new page instead of linking it. */
  importCopy(): Promise<void>;
  /** Save the open page to its linked file, asking where when it has none. */
  save(): Promise<void>;
  /** Choose where to save the open page, link it there and write it. */
  saveAs(): Promise<void>;
  /** Save bytes where the user chooses (exports); false when cancelled. */
  saveBytes(name: string, data: Uint8Array): Promise<boolean>;
  /** Open files handed over before the UI was ready (call after `documents.start()`). */
  openPending(): Promise<void>;
}

const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1) || path;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useDesktop(options: DesktopOptions): Desktop {
  const glue: Promise<Glue> | undefined = isTauriDesktop() ? import("../desktop") : undefined;
  const link = shallowRef<LinkedFile>();
  // Before the first render `source` is empty: not a difference.
  const dirty = computed(
    () => !!link.value && options.source.value !== "" && options.source.value !== link.value.saved,
  );
  let disposed = false;
  let unlistenMenu: (() => void) | undefined;
  let unlistenFiles: (() => void) | undefined;
  let unlistenClose: (() => void) | undefined;

  /** Read the files next to an opened `.typ` that the document refers to. */
  async function readReferenced(m: Glue, file: OpenedFile): Promise<ProjectFile[]> {
    const files = await Promise.all(
      file.files.map(async (path) => {
        try {
          return { path, data: await m.readOpenedFile(file.path, path) };
        } catch {
          // Deleted since it was opened: the compile reports it missing.
          return undefined;
        }
      }),
    );
    return files.filter((found): found is ProjectFile => !!found);
  }

  async function refreshLink() {
    const m = await glue;
    const id = options.workspace.currentId.value;
    if (!m || !id) return;
    const found = await m.getLink(id).catch(() => null);
    if (options.workspace.currentId.value !== id) return;
    link.value = found ?? undefined;
  }

  /** Open a `.typ` that was read from disk: link it to a page (or find that page). */
  async function openFile(m: Glue, file: OpenedFile) {
    const existing = await m.findLink(file.path);
    // A stale link (its page was deleted) is replaced below.
    if (existing && options.workspace.get(existing.pageId)) {
      await options.documents.switchTo(existing.pageId);
      if (existing.changed) await offerReload(m, file, existing.pageId);
      return;
    }
    const id = await options.documents.createPage(file.title);
    if (!id) return;
    await options.pageFiles.addFiles(await readReferenced(m, file));
    await options.documents.importInto(id, file.source);
    await m.linkOpened(id, file.path, await options.serialize());
    await refreshLink();
    options.notify(`Opened ${basename(file.path)}`);
  }

  /** The page's file changed on disk: offer the disk version (never silently). */
  async function offerReload(m: Glue, file: OpenedFile, pageId: string) {
    const name = basename(file.path);
    const load = await m.confirm(
      `${name} changed on disk since Mycel last saved it. Load the version on disk? ` +
        "Changes made in Mycel to that page are replaced.",
      "Load",
      "File changed on disk",
    );
    if (!load) return;
    await options.documents.switchTo(pageId);
    await options.pageFiles.addFiles(await readReferenced(m, file));
    await options.documents.importInto(pageId, file.source);
    await m.linkOpened(pageId, file.path, await options.serialize());
    await refreshLink();
    options.notify(`Loaded ${name} from disk`);
  }

  /** Files opened from outside (command line, file manager, a second launch). */
  async function takeOpened() {
    const m = await glue;
    if (!m) return;
    try {
      await options.documents.init();
      for (const file of await m.takeOpened()) await openFile(m, file);
    } catch (error) {
      options.notify(`Couldn't open the file: ${message(error)}`);
    }
  }

  async function open() {
    const m = await glue;
    if (!m) return;
    try {
      await options.documents.init();
      const file = await m.openDialog();
      if (file) await openFile(m, file);
    } catch (error) {
      options.notify(`Couldn't open the file: ${message(error)}`);
    }
  }

  /** A page that is a copy of a file: the file on disk stays untouched. */
  async function importCopy() {
    const m = await glue;
    if (!m) return;
    try {
      await options.documents.init();
      const file = await m.openDialog();
      if (!file) return;
      const id = await options.documents.createPage(file.title);
      if (!id) return;
      await options.pageFiles.addFiles(await readReferenced(m, file));
      await options.documents.importInto(id, file.source);
      options.notify(`Imported ${basename(file.path)}`);
    } catch (error) {
      options.notify(`Couldn't import the file: ${message(error)}`);
    }
  }

  /**
   * Write the page's files next to its linked file (only ones that aren't
   * there: an existing file is never replaced). Returns how many it wrote.
   */
  async function writeMissing(m: Glue, pageId: string): Promise<number> {
    const files = await options.pageFiles.list();
    if (!files.length) return 0;
    try {
      const missing = new Set(await m.missingFiles(pageId, files.map((file) => file.path)));
      let wrote = 0;
      for (const file of files) {
        if (missing.has(file.path) && (await m.writeNewFile(pageId, file.path, file.data))) wrote++;
      }
      return wrote;
    } catch (error) {
      options.notify(`Saved the document, but couldn't write its other files: ${message(error)}`);
      return 0;
    }
  }

  /** Write the open page `source` to `path` (its link), asking before overwriting a changed file. */
  async function write(m: Glue, pageId: string, path: string, source: string) {
    let outcome = await m.saveLinked(pageId, source, false);
    if (outcome === "changed") {
      const overwrite = await m.confirm(
        `${basename(path)} changed on disk since Mycel last saved it. Overwrite it with this page?`,
        "Overwrite",
        "File changed on disk",
      );
      if (!overwrite) {
        options.notify(`Not saved: ${basename(path)} changed on disk`);
        return;
      }
      outcome = await m.saveLinked(pageId, source, true);
    }
    const extra = await writeMissing(m, pageId);
    await refreshLink();
    const also = extra === 1 ? " and 1 file" : extra ? ` and ${extra} files` : "";
    options.notify(`Saved ${basename(path)}${also}`);
  }

  async function save() {
    const m = await glue;
    const id = options.workspace.currentId.value;
    if (!m || !id || !options.workspace.currentPage.value) return;
    try {
      const found = await m.getLink(id);
      if (!found) return await saveAs();
      const source = await options.serialize();
      // The user may have switched pages while the engine answered.
      if (options.workspace.currentId.value !== id) return;
      await write(m, id, found.path, source);
    } catch (error) {
      options.notify(`Couldn't save: ${message(error)}`);
    }
  }

  async function saveAs() {
    const m = await glue;
    const id = options.workspace.currentId.value;
    const page = options.workspace.currentPage.value;
    if (!m || !id || !page) return;
    try {
      const path = await m.saveAsDialog(id, `${fileStem(page.title)}.typ`);
      if (!path) return;
      const source = await options.serialize();
      if (options.workspace.currentId.value === id) await write(m, id, path, source);
    } catch (error) {
      options.notify(`Couldn't save: ${message(error)}`);
    }
  }

  async function saveBytes(name: string, data: Uint8Array): Promise<boolean> {
    const m = await glue;
    if (!m) return false;
    return (await m.saveBytes(name, data)) !== null;
  }

  // The menu bar and files handed over by the OS or a second launch.
  if (glue) {
    void glue
      .then(async (m) => {
        if (disposed) return;
        unlistenMenu = await m.onMenu((id) => {
          // Quit and Close Window are ours on Linux and Windows (GTK has no
          // native ones), and both go through the close guard.
          if (id === "quit" || id === "close-window") void m.requestClose();
          else void runCommand(id);
        });
        unlistenFiles = await m.onFilesOpened(() => void takeOpened());
        // The page lives in the store either way; this is about the file.
        // `window.confirm` is never shown in WebKitGTK, so ask natively.
        unlistenClose = await m.onCloseRequested(async () => {
          if (!dirty.value) return true;
          const title = options.workspace.currentPage.value?.title || "This page";
          const file = basename(link.value?.path ?? "its file");
          try {
            return await m.confirm(
              `${title} has changes that aren't saved to ${file}. Close anyway?`,
              "Close",
              "Unsaved changes",
            );
          } catch (error) {
            options.notify(`Couldn't ask before closing: ${message(error)}`);
            return false;
          }
        });
      })
      .catch(() => undefined);
  }

  async function runCommand(id: string) {
    try {
      await options.command(id);
    } catch (error) {
      options.notify(`Couldn't run that command: ${message(error)}`);
    }
  }

  watch(
    () => options.workspace.currentId.value,
    () => {
      // Don't compare a new page's source with the previous page's file.
      link.value = undefined;
      void refreshLink();
    },
    { immediate: true },
  );

  // The window title: the page and whether it differs from its file.
  if (glue) {
    watchEffect(() => {
      const page = options.workspace.currentPage.value;
      const title = page ? `${page.title || "Untitled"}${dirty.value ? " •" : ""} — Mycel` : "Mycel";
      void glue.then((m) => m.setWindowTitle(title)).catch(() => undefined);
    });
  }

  onBeforeUnmount(() => {
    disposed = true;
    unlistenMenu?.();
    unlistenFiles?.();
    unlistenClose?.();
  });

  return { active: !!glue, link, dirty, open, importCopy, save, saveAs, saveBytes, openPending: takeOpened };
}
