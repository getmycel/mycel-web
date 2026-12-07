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
import { type BlockDoc, convertDocument } from "@mycel/engine";
import { computed, onBeforeUnmount, shallowRef, watch, watchEffect, type ComputedRef, type Ref } from "vue";
import { isTauriDesktop } from "../connect";
import type { ProjectFile } from "../protocol";
import { exportBundle, fileStem, unpackBundle } from "../utils/projectFiles";
import { pageThumbnail } from "../utils/thumbnail";
import type { PaneHandle } from "../components/pane/context";
import { filesEdited, markFilesSaved } from "./usePageFiles";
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
  /** The focused pane (its document, files and source); none while starting. */
  pane(): PaneHandle | undefined;
  /** Every open pane (closing the window checks all of their pages). */
  panes(): PaneHandle[];
  workspace: WorkspaceState;
  /** Open the workspace and its library, for files handed over early. */
  ready(): Promise<void>;
  /** Serialize the focused pane's document as portable Typst (exactly what a save writes). */
  serialize(): Promise<string>;
  /** Ask a yes/no question in the app; `true` when the user chooses `ok`. */
  confirm(message: string, ok: string, title: string): Promise<boolean>;
  /** Ask with three answers: `ok` (`"confirm"`), `alternative` (`"alternative"`) or Cancel. */
  choose(message: string, ok: string, alternative: string, title: string): Promise<"confirm" | "alternative" | "cancel">;
  /** Remove page `id` from the workspace (the working copy of a closed file). */
  removePage(id: string): Promise<void>;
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
  /** Close open file `id`: ask to save unsaved changes, then drop its working copy (the file stays). */
  closeFile(id: string): Promise<void>;
  /** Show open file `id` in the file manager. */
  showInFolder(id: string): Promise<void>;
  /** Show the file at `path` (absolute) in the file manager. */
  revealPath(path: string): Promise<void>;
  /** Rename the open page's file to `name` in its folder (same extension). */
  renameFile(name: string): Promise<void>;
  /** Copy open file `id` (with its files) into a new workspace page; the file stays open. */
  copyIntoWorkspace(id: string): Promise<void>;
  /** Open a project's main `.typ` found in a local folder (absolute path). */
  openProject(path: string): Promise<void>;
  /**
   * Before closing or restarting: true when nothing is unsaved to a linked
   * file, or the user chooses `action` (the button label, e.g. "Restart") anyway.
   */
  confirmUnsaved(action: string): Promise<boolean>;
  /** Run a menu bar item's id as if it was chosen there (its shortcut keys while the bar is hidden). */
  menuItem(id: string): void;
}

const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1) || path;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useDesktop(options: DesktopOptions): Desktop {
  const glue: Promise<Glue> | undefined = isTauriDesktop() ? import("../desktop") : undefined;
  const link = shallowRef<LinkedFile>();
  /** The focused pane's page (the one the native menus act on). */
  const pageId = () => options.pane()?.documents.pageId.value;
  const currentPage = () => {
    const id = pageId();
    // Read the list, not the workspace map: titles change with page content.
    return id ? options.workspace.pageList.value.find((page) => page.id === id) : undefined;
  };
  // Before the first render `source` is empty: not a difference.
  const dirty = computed(() => {
    const pane = options.pane();
    const id = pane?.documents.pageId.value;
    if (!link.value || !pane || !id) return false;
    if (filesEdited(id)) return true;
    return pane.engine.source.value !== "" && pane.engine.source.value !== link.value.saved;
  });
  let disposed = false;
  let unlistenMenu: (() => void) | undefined;
  let unlistenFiles: (() => void) | undefined;
  let unlistenNotify: (() => void) | undefined;
  let unlistenLinked: (() => void) | undefined;
  let unlistenClose: (() => void) | undefined;

  /** Whether a linked or opened path is a `.mycel` file. */
  const isBundlePath = (path: string) => path.toLowerCase().endsWith(".mycel");

  /** The page in `pane` as `.mycel` bytes: `source`, its files and the packages it uses. */
  async function bundleOf(pane: PaneHandle, source: string): Promise<Uint8Array> {
    const [files, packages, thumbnail] = await Promise.all([
      pane.pageFiles.list(),
      pane.engine.requestPackages(),
      pageThumbnail(pane.engine.pages.value),
    ]);
    const title = options.workspace.get(pane.documents.pageId.value ?? "")?.title;
    return exportBundle(title, source, files, packages, thumbnail).bytes;
  }

  /**
   * An opened file's document: a `.typ` with the files it refers to, an
   * unpacked `.mycel`, or a converted `.docx` or Markdown file (with `notes`
   * on what the conversion left out).
   */
  async function contentsOf(
    m: Glue,
    file: OpenedFile,
  ): Promise<{ title: string; source: string; files: ProjectFile[]; notes?: string[] }> {
    if (file.bundle) return unpackBundle(file.path, await m.openedBytes(file.path));
    if (file.convert) {
      const name = basename(file.path);
      const bytes = await m.openedBytes(file.path);
      let converted = await convertDocument(name, bytes);
      // A Markdown file's images sit next to it: read them, and convert
      // again knowing which are missing (they become their alt text).
      const found = await readNextTo(m, file.path, converted.references);
      if (found.length < converted.references.length) {
        converted = await convertDocument(name, bytes, found.map((f) => f.path));
      }
      const files = [...converted.files, ...found];
      return { title: file.title, source: converted.source, files, notes: converted.notes };
    }
    return { title: file.title, source: file.source, files: await readReferenced(m, file) };
  }

  /** Read the files next to an opened `.typ` that the document refers to. */
  function readReferenced(m: Glue, file: OpenedFile): Promise<ProjectFile[]> {
    return readNextTo(m, file.path, file.files);
  }

  /** Read `paths` (relative to the opened file at `opened`), leaving out the ones that are missing. */
  async function readNextTo(m: Glue, opened: string, paths: readonly string[]): Promise<ProjectFile[]> {
    const files = await Promise.all(
      paths.map(async (path) => {
        try {
          return { path, data: await m.readOpenedFile(opened, path) };
        } catch {
          // Missing (or deleted since it was opened).
          return undefined;
        }
      }),
    );
    return files.filter((found): found is ProjectFile => !!found);
  }

  async function refreshLink() {
    const m = await glue;
    const id = options.pane()?.documents.pageId.value;
    if (!m || !id) return;
    const found = await m.getLink(id).catch(() => null);
    if (options.pane()?.documents.pageId.value !== id) return;
    link.value = found ?? undefined;
    // The link may be new (or point elsewhere): watch the file it names.
    void syncWatch();
  }

  /** Open a `.typ` that was read from disk: link it to a page (or find that page). */
  async function openFile(m: Glue, file: OpenedFile) {
    // A .docx or Markdown file becomes a copy: saving writes Typst, which
    // must never land in the original.
    if (file.convert) return importCopyOf(m, file);
    const pane = options.pane();
    if (!pane) return;
    const existing = await m.findLink(file.path);
    // A stale link (its page was deleted) is replaced below.
    if (existing && options.workspace.get(existing.pageId)) {
      // Pages linked before open files existed join them now.
      options.workspace.setFile(existing.pageId, file.path);
      await pane.documents.open(existing.pageId);
      if (existing.changed) await reviewLinked(m, existing.pageId);
      return;
    }
    const contents = await contentsOf(m, file);
    const id = await pane.documents.createPage(contents.title);
    if (!id) return;
    await pane.pageFiles.addFiles(contents.files);
    await pane.documents.importInto(id, contents.source);
    await m.linkOpened(id, file.path, await options.serialize());
    if (!file.bundle) await noteLoaded(m, id, contents.files);
    else markFilesSaved(id);
    options.workspace.setFile(id, file.path);
    await refreshLink();
    options.notify(`Opened ${basename(file.path)}`);
  }

  /** The pane showing page `id` (the focused one when several do). */
  function paneShowing(id: string): PaneHandle | undefined {
    const focused = options.pane();
    if (focused?.documents.pageId.value === id) return focused;
    return options.panes().find((pane) => pane.documents.pageId.value === id);
  }

  /** Resolves true once `pane` has page `id` open with its editor built (false after `ms`). */
  async function editorReady(pane: PaneHandle, id: string, ms = 10_000): Promise<boolean> {
    const ready = () => !!pane.editor.value && pane.documents.pageId.value === id;
    if (ready()) return true;
    return new Promise<boolean>((resolve) => {
      let stop = () => {};
      const timer = setTimeout(() => {
        stop();
        resolve(false);
      }, ms);
      stop = watch(ready, (now) => {
        if (!now) return;
        clearTimeout(timer);
        stop();
        resolve(true);
      });
    });
  }

  /** The Typst source of `pane`'s document, as a save writes it. */
  async function serializePane(pane: PaneHandle): Promise<string> {
    // The main document, even while the pane shows one of its chapters.
    const doc = pane.shown.mainDoc();
    if (!doc) throw new Error("no page is open");
    return pane.engine.serialize(doc);
  }

  /** Pages whose file is being checked or asked about; a second trigger for the page joins the first. */
  const reviewing = new Map<string, Promise<void>>();
  /** Pages whose deleted file was already announced (once until it is back). */
  const announcedMissing = new Set<string>();

  /**
   * Compare the page's file with what Mycel last read or wrote, and when it
   * differs ask (never silently): load the disk version, or keep Mycel's.
   * A deleted file is only announced, once. Runs when a page opens in a pane,
   * when the file is opened again and when the watcher sees an outside change.
   */
  function reviewLinked(m: Glue, id: string): Promise<void> {
    const running = reviewing.get(id);
    if (running) return running;
    const done = askAboutLinked(m, id)
      .catch((error) => options.notify(`Couldn't check the linked file: ${message(error)}`))
      .finally(() => reviewing.delete(id));
    reviewing.set(id, done);
    return done;
  }

  async function askAboutLinked(m: Glue, id: string) {
    const state = await m.checkLink(id);
    // Not linked, or the page left the panes while the check ran.
    if (!state || !paneShowing(id)) return;
    if (state === "same") {
      announcedMissing.delete(id);
      return;
    }
    const found = await m.getLink(id);
    if (!found) return;
    const name = basename(found.path);
    if (state === "missing") {
      if (!announcedMissing.has(id)) {
        announcedMissing.add(id);
        options.notify(`${name} was deleted from disk. Saving writes it again.`);
      }
      return;
    }
    announcedMissing.delete(id);
    const load = await options.confirm(
      `${name} changed on disk since Mycel last saved it. Load the version on disk? ` +
        "Changes made in Mycel to that page are replaced. Cancel keeps Mycel's version, " +
        "and the next save overwrites the file.",
      "Load",
      "File changed on disk",
    );
    if (load) {
      await loadFromDisk(m, id, name);
    } else {
      // Record the file as it is now, so this change isn't asked about again.
      await m.keepLink(id);
      await refreshLink();
      options.notify(`Kept Mycel's version of ${name}. Save to overwrite the file`);
    }
  }

  /** Replace the page's content with its file's and link it again. */
  async function loadFromDisk(m: Glue, id: string, name: string) {
    const file = await m.reloadLink(id);
    const pane = paneShowing(id);
    if (!pane || !(await editorReady(pane, id))) {
      options.notify(`Didn't load ${name}: its page is no longer open. Open the page to be asked again`);
      return;
    }
    const contents = await contentsOf(m, file);
    await pane.pageFiles.addFiles(contents.files);
    // A failed import never answers; don't leave this page unreviewable.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("the import timed out")), 20_000);
    });
    try {
      await Promise.race([pane.documents.importInto(id, contents.source), timedOut]);
    } finally {
      clearTimeout(timer);
    }
    await m.linkOpened(id, file.path, await serializePane(pane));
    if (!file.bundle) await noteLoaded(m, id, contents.files);
    else markFilesSaved(id);
    await refreshLink();
    options.notify(`Loaded ${name} from disk`);
  }

  /** The pages open in the panes (the ones whose files are watched). */
  const shownPageIds = () => [
    ...new Set(options.panes().map((pane) => pane.documents.pageId.value).filter((id): id is string => !!id)),
  ];

  let syncing: Promise<void> = Promise.resolve();
  /** Tell the app which linked files to watch: those of the pages open in the panes. */
  function syncWatch(): Promise<void> {
    // One at a time and in order: the last call must be the last one applied.
    syncing = syncing.then(async () => {
      const m = await glue;
      if (!m || disposed) return;
      await m
        .watchLinks(shownPageIds())
        .catch((error) => options.notify(`Couldn't watch linked files: ${message(error)}`));
    });
    return syncing;
  }

  /** Files opened from outside (command line, file manager, a second launch). */
  async function takeOpened() {
    const m = await glue;
    if (!m) return;
    try {
      await options.ready();
      for (const file of await m.takeOpened()) await openFile(m, file);
    } catch (error) {
      options.notify(`Couldn't open the file: ${message(error)}`);
    }
  }

  async function open() {
    const m = await glue;
    if (!m) return;
    try {
      await options.ready();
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
      await options.ready();
      const pane = options.pane();
      if (!pane) return;
      const file = await m.openDialog(true);
      if (file) await importCopyOf(m, file);
    } catch (error) {
      options.notify(`Couldn't import the file: ${message(error)}`);
    }
  }

  /** Make a page from an opened file without linking it. */
  async function importCopyOf(m: Glue, file: OpenedFile) {
    const pane = options.pane();
    if (!pane) return;
    const contents = await contentsOf(m, file);
    const id = await pane.documents.createPage(contents.title);
    if (!id) return;
    await pane.pageFiles.addFiles(contents.files);
    await pane.documents.importInto(id, contents.source);
    const notes = contents.notes?.length ? `. ${contents.notes.join(", ")}` : "";
    options.notify(`Imported ${basename(file.path)}${notes}`);
  }

  /**
   * Write the page's other files next to its linked file. A file changed on
   * disk since Mycel last read or wrote it (or one Mycel never read) is only
   * overwritten when the user agrees. Returns whether every file was written.
   */
  async function writeFiles(m: Glue, pageId: string): Promise<boolean> {
    try {
      const files = (await options.pane()?.pageFiles.list()) ?? [];
      const changed: ProjectFile[] = [];
      for (const file of files) {
        if ((await m.saveProjectFile(pageId, file.path, file.data)) === "changed") changed.push(file);
      }
      if (!changed.length) return true;
      const names = changed.map((file) => file.path).join(", ");
      const overwrite = await options.confirm(
        changed.length === 1
          ? `${names} changed on disk since Mycel last saved it. Overwrite it with this page's version?`
          : `${changed.length} files changed on disk since Mycel last saved them: ${names}. Overwrite them with this page's versions?`,
        "Overwrite",
        "Files changed on disk",
      );
      if (!overwrite) {
        options.notify(`Saved the document, but not ${names}: changed on disk`);
        return false;
      }
      for (const file of changed) await m.saveProjectFile(pageId, file.path, file.data, true);
      return true;
    } catch (error) {
      options.notify(`Saved the document, but couldn't write its other files: ${message(error)}`);
      return false;
    }
  }

  /** After loading page `id` from disk: its files are known as they are there, and nothing is unsaved. */
  async function noteLoaded(m: Glue, id: string, files: readonly ProjectFile[]) {
    await m.noteProjectFiles(id, files.map((file) => file.path));
    markFilesSaved(id);
  }

  /** Write the open page `source` to `path` (its link), asking before overwriting a changed file. */
  async function write(m: Glue, pageId: string, path: string, source: string) {
    const pane = options.pane();
    // A .mycel file holds everything; a .typ gets its files written next to it.
    const bundle = isBundlePath(path) && pane ? await bundleOf(pane, source) : undefined;
    let outcome = await m.saveLinked(pageId, source, false, bundle);
    if (outcome === "changed") {
      const overwrite = await options.confirm(
        `${basename(path)} changed on disk since Mycel last saved it. Overwrite it with this page?`,
        "Overwrite",
        "File changed on disk",
      );
      if (!overwrite) {
        options.notify(`Not saved: ${basename(path)} changed on disk`);
        return;
      }
      outcome = await m.saveLinked(pageId, source, true, bundle);
    }
    // A .mycel holds the files; a .typ has them written next to it.
    const complete = bundle ? true : await writeFiles(m, pageId);
    if (complete) {
      markFilesSaved(pageId);
      options.notify(`Saved ${basename(path)}`);
    }
    // After the files: newly written ones are watched from now on.
    await refreshLink();
    // `dirty` compares the last full compile's source with what was saved. In
    // edit mode (and beside a preview pane) that compile waits for a pause in
    // typing, so the page would read "unsaved" until then: compile now.
    pane?.render(0);
  }

  async function save() {
    const m = await glue;
    const id = pageId();
    if (!m || !id || !currentPage()) return;
    try {
      const found = await m.getLink(id);
      if (!found) return await saveAs();
      const source = await options.serialize();
      // The user may have switched pages while the engine answered.
      if (pageId() !== id) return;
      await write(m, id, found.path, source);
    } catch (error) {
      options.notify(`Couldn't save: ${message(error)}`);
    }
  }

  async function saveAs() {
    const m = await glue;
    const id = pageId();
    const page = currentPage();
    if (!m || !id || !page) return;
    try {
      if (!page.file) {
        const move = await options.confirm(
          `"${page.title || "Untitled"}" will be saved as a file and leave the workspace: it is listed under ` +
            "Open files, and Ctrl+S saves it to the file. To keep it in the workspace instead, use Export .mycel.",
          "Save as file",
          "Save as file",
        );
        if (!move) return;
      }
      // A .mycel file by default (one file, like a .docx); .typ is in the dialog's types.
      const path = await m.saveAsDialog(id, `${fileStem(page.title)}.mycel`);
      if (!path) return;
      const source = await options.serialize();
      if (pageId() === id) {
        await write(m, id, path, source);
        options.workspace.setFile(id, path);
      }
    } catch (error) {
      options.notify(`Couldn't save: ${message(error)}`);
    }
  }

  async function closeFile(id: string) {
    const m = await glue;
    const meta = options.workspace.get(id);
    if (!m || !meta?.file) return;
    const name = basename(meta.file);
    try {
      // Its unsaved changes can only be known with its document open.
      let pane = paneShowing(id);
      if (!pane) {
        pane = options.pane();
        await pane?.documents.open(id);
      }
      if (!pane || !(await editorReady(pane, id))) return;
      const found = await m.getLink(id);
      const source = await serializePane(pane);
      if (found && (source !== found.saved || filesEdited(id))) {
        const choice = await options.choose(
          `${name} has changes that aren't saved. Save them before closing?`,
          "Save",
          "Don't save",
          "Close file",
        );
        if (choice === "cancel") return;
        if (choice === "confirm") await write(m, id, found.path, source);
      }
      await options.removePage(id);
      options.notify(`Closed ${name}`);
    } catch (error) {
      options.notify(`Couldn't close ${name}: ${message(error)}`);
    }
  }

  async function showInFolder(id: string) {
    const file = options.workspace.get(id)?.file;
    if (file) await revealPath(file);
  }

  async function revealPath(path: string) {
    const m = await glue;
    if (!m) return;
    await m.revealFile(path).catch((error: unknown) => options.notify(`Couldn't show the folder: ${message(error)}`));
  }

  async function renameFile(name: string) {
    const m = await glue;
    const id = pageId();
    if (!m || !id || !options.workspace.get(id)?.file) return;
    try {
      const path = await m.renameLink(id, name);
      options.workspace.setFile(id, path);
      if (id === pageId() && link.value) link.value = { ...link.value, path };
      // The watcher follows paths: point it at the new one.
      await syncWatch();
      options.notify(`Renamed to ${name}`);
    } catch (error) {
      options.notify(`Couldn't rename the file: ${message(error)}`);
    }
  }

  async function copyIntoWorkspace(id: string) {
    const meta = options.workspace.get(id);
    if (!meta?.file) return;
    const title = meta.title || "Untitled";
    try {
      // The copy is made from the page as it is here, unsaved changes included.
      let pane = paneShowing(id);
      if (!pane) {
        pane = options.pane();
        await pane?.documents.open(id);
      }
      if (!pane || !(await editorReady(pane, id))) return;
      const source = await serializePane(pane);
      const files = await pane.pageFiles.list();
      const copy = await pane.documents.createPage(title);
      if (!copy) return;
      await pane.pageFiles.addFiles(files);
      await pane.documents.importInto(copy, source);
      options.notify(`Copied "${title}" into the workspace`);
    } catch (error) {
      options.notify(`Couldn't copy "${title}": ${message(error)}`);
    }
  }

  async function openProject(path: string) {
    const m = await glue;
    if (!m) return;
    try {
      await options.ready();
      await openFile(m, await m.openFolderProject(path));
    } catch (error) {
      options.notify(`Couldn't open ${basename(path)}: ${message(error)}`);
    }
  }

  async function saveBytes(name: string, data: Uint8Array): Promise<boolean> {
    const m = await glue;
    if (!m) return false;
    return (await m.saveBytes(name, data)) !== null;
  }

  /** Every open page (in any pane) whose source differs from its linked file. */
  async function unsavedPages(m: Glue): Promise<{ title: string; file: string }[]> {
    const seen = new Set<string>();
    const unsaved: { title: string; file: string }[] = [];
    for (const pane of options.panes()) {
      const id = pane.documents.pageId.value;
      const source = pane.engine.source.value;
      // Before the first render `source` is empty: not a difference.
      if (!id || seen.has(id) || source === "") continue;
      seen.add(id);
      const found = id === pageId() ? link.value : await m.getLink(id).catch(() => null);
      if (!found || (source === found.saved && !filesEdited(id))) continue;
      const title = options.workspace.pageList.value.find((page) => page.id === id)?.title;
      unsaved.push({ title: title || "Untitled", file: basename(found.path) });
    }
    return unsaved;
  }

  /**
   * Before the app closes or restarts: true when no open page differs from its
   * file, or the user chooses `action` anyway. The page lives in the store
   * either way; this is about the file. `window.confirm` is never shown in
   * WebKitGTK, so the app asks itself.
   */
  async function confirmUnsaved(action: string): Promise<boolean> {
    if (!glue) return true;
    try {
      const unsaved = await unsavedPages(await glue);
      if (unsaved.length === 0) return true;
      const text =
        unsaved.length === 1
          ? `${unsaved[0]!.title} has changes that aren't saved to ${unsaved[0]!.file}.`
          : `${unsaved.length} pages have changes that aren't saved to their files: ` +
            `${unsaved.map((page) => `${page.title} (${page.file})`).join(", ")}.`;
      return await options.confirm(`${text} ${action} anyway?`, action, "Unsaved changes");
    } catch (error) {
      options.notify(`Couldn't check for unsaved changes: ${message(error)}`);
      return false;
    }
  }

  // The menu bar and files handed over by the OS or a second launch.
  if (glue) {
    void glue
      .then(async (m) => {
        if (disposed) return;
        unlistenMenu = await m.onMenu(menuItem);
        unlistenFiles = await m.onFilesOpened(() => void takeOpened());
        unlistenNotify = await m.onNotify((text) => options.notify(text));
        unlistenLinked = await m.onLinkedFileChanged((id) => void reviewLinked(m, id));
        unlistenClose = await m.onCloseRequested(() => confirmUnsaved("Close"));
      })
      .catch(() => undefined);
  }

  function menuItem(id: string) {
    // Quit and Close Window are ours on Linux and Windows (GTK has no
    // native ones), and both go through the close guard.
    if (id === "quit" || id === "close-window") void glue?.then((m) => m.requestClose());
    else void runCommand(id);
  }

  async function runCommand(id: string) {
    try {
      await options.command(id);
    } catch (error) {
      options.notify(`Couldn't run that command: ${message(error)}`);
    }
  }

  watch(
    () => pageId(),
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
      const page = currentPage();
      const title = page ? `${page.title || "Untitled"}${dirty.value ? " •" : ""} — Mycel` : "Mycel";
      void glue.then((m) => m.setWindowTitle(title)).catch(() => undefined);
    });
  }

  // Linked pages as they open in a pane (a page switch, the restored panes at
  // startup, the second pane): compare the file with what Mycel last read or
  // wrote, and keep the watched files those of the pages now open.
  if (glue) {
    let shown = new Set<string>();
    watch(
      () => JSON.stringify(shownPageIds()),
      () => {
        const ids = shownPageIds();
        const opened = ids.filter((id) => !shown.has(id));
        shown = new Set(ids);
        void syncWatch();
        if (opened.length) void glue.then((m) => Promise.all(opened.map((id) => reviewLinked(m, id))));
      },
      { immediate: true },
    );
  }

  onBeforeUnmount(() => {
    disposed = true;
    unlistenMenu?.();
    unlistenFiles?.();
    unlistenNotify?.();
    unlistenLinked?.();
    unlistenClose?.();
  });

  return {
    active: !!glue,
    link,
    dirty,
    open,
    importCopy,
    save,
    saveAs,
    saveBytes,
    openPending: takeOpened,
    closeFile,
    showInFolder,
    revealPath,
    renameFile,
    copyIntoWorkspace,
    openProject,
    confirmUnsaved,
    menuItem,
  };
}
