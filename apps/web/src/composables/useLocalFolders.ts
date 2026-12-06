/**
 * The sidebar's workspace kinds: the Mycel workspace (pages in app storage)
 * and local folders, where the files on disk are the truth and the sidebar
 * lists the Typst projects found there. Folders are this device's: the
 * desktop app keeps their paths, a Chromium browser their handles
 * (IndexedDB). Other browsers have no local folders.
 *
 * `space` is what the sidebar shows: `"mycel"`, `"files"` (single files
 * opened from disk), or a folder's id.
 */
import { computed, shallowRef, watch, type ComputedRef, type ShallowRef } from "vue";
import { isTauriDesktop, isTauriMobile } from "../connect";
import type { ProjectFile } from "../protocol";
import type { ScannedProject } from "../utils/folderScan";
import {
  canUseFolders,
  type DirectoryHandle,
  hasAccess,
  loadHandle,
  pickDirectory,
  readFileAt,
  scanDirectory,
  storeHandle,
  writeFileAt,
} from "../utils/webFolders";
import type { Desktop } from "./useDesktop";
import type { WebFolderFiles } from "./useWebFolderFiles";

/** A local folder added to the sidebar. */
export interface LocalFolder {
  id: string;
  name: string;
  /** Its absolute path (desktop); in the browser the handle is kept apart. */
  path?: string;
}

/** A Typst project in the current folder. */
export interface LocalProject extends ScannedProject {
  /** Its main `.typ`, absolute (desktop). */
  path?: string;
}

/** Where the current folder's project list stands. */
export type FolderStatus = "idle" | "loading" | "ready" | "needs-access" | "error";

export type Space = "mycel" | "files" | (string & {});

export interface LocalFoldersOptions {
  desktop: Desktop;
  /** Set once the web backend exists (it needs the folders' handles). */
  webFiles(): WebFolderFiles | undefined;
  notify(text: string): void;
}

export interface LocalFolders {
  /** Whether this app can open local folders (desktop, or a Chromium browser). */
  supported: boolean;
  folders: ShallowRef<readonly LocalFolder[]>;
  space: ShallowRef<Space>;
  /** The folder the sidebar shows, if it shows one. */
  current: ComputedRef<LocalFolder | undefined>;
  projects: ShallowRef<readonly LocalProject[]>;
  status: ShallowRef<FolderStatus>;
  /** Why the last scan failed. */
  error: ShallowRef<string | undefined>;
  show(space: Space): void;
  /** Pick a folder and show it. */
  add(): Promise<void>;
  /** Take folder `id` off the sidebar (nothing on disk changes). */
  remove(id: string): Promise<void>;
  /** Scan the current folder again. */
  refresh(): Promise<void>;
  /** Ask the browser for access to the current folder again (within a click). */
  allow(): Promise<void>;
  /** Open one of the current folder's projects. */
  open(project: LocalProject): Promise<void>;
  /** Show a project's main `.typ` in the file manager (desktop: projects with a `path`). */
  reveal(project: LocalProject): Promise<void>;
  /** Folder `id`'s handle, with access (browser); asks when it may. */
  handle(id: string): Promise<DirectoryHandle | undefined>;
  /**
   * Write a page as a new Typst project (`<name>/main.typ` and its files) into
   * a folder the user picks. Nothing existing is replaced; returns the
   * project's folder name, or `undefined` when cancelled.
   */
  exportProject(name: string, source: string, files: readonly ProjectFile[]): Promise<string | undefined>;
}

const FOLDERS = "mycel:local-folders";
const SPACE = "mycel:space";

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function keep(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

/** `name`, or `name 2`, `name 3`… : the first for which `free` says yes. */
async function freeName(name: string, free: (candidate: string) => Promise<boolean>): Promise<string> {
  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? name : `${name} ${n}`;
    if (await free(candidate)) return candidate;
  }
  throw new Error(`there are too many folders named ${name}`);
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const nameOf = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;

export function useLocalFolders(options: LocalFoldersOptions): LocalFolders {
  const desktop = isTauriDesktop();
  // Newer Android WebViews have `showDirectoryPicker`, but in the Tauri app
  // it goes through Tauri's file chooser, which crashes on folders.
  const supported = desktop || (canUseFolders() && !isTauriMobile());
  const folders = shallowRef<readonly LocalFolder[]>(supported ? load<LocalFolder[]>(FOLDERS, []) : []);
  const remembered = load<Space>(SPACE, "mycel");
  const space = shallowRef<Space>(
    remembered === "mycel" || remembered === "files" || folders.value.some((f) => f.id === remembered) ? remembered : "mycel",
  );
  const current = computed(() => folders.value.find((folder) => folder.id === space.value));
  const projects = shallowRef<readonly LocalProject[]>([]);
  const status = shallowRef<FolderStatus>("idle");
  const error = shallowRef<string>();
  const glue = desktop ? import("../desktop") : undefined;

  function setFolders(next: readonly LocalFolder[]) {
    folders.value = next;
    keep(FOLDERS, next);
  }

  function show(next: Space) {
    space.value = next;
    keep(SPACE, next);
  }

  async function handle(id: string, ask = true): Promise<DirectoryHandle | undefined> {
    const found = await loadHandle(id).catch(() => undefined);
    if (!found) return undefined;
    return (await hasAccess(found, ask)) ? found : undefined;
  }

  /** Each scan's number: a slower, older one doesn't overwrite a newer one. */
  let scans = 0;
  async function refresh() {
    const folder = current.value;
    const n = ++scans;
    if (!folder) {
      projects.value = [];
      status.value = "idle";
      return;
    }
    status.value = "loading";
    error.value = undefined;
    try {
      let found: LocalProject[];
      const m = await glue;
      if (m && folder.path) {
        found = await m.scanFolder(folder.path);
      } else {
        // Scanning is no user action: the browser may only be asked from a click ("Allow").
        const dir = await handle(folder.id, false);
        if (!dir) {
          if (n === scans) status.value = "needs-access";
          return;
        }
        found = await scanDirectory(dir);
      }
      if (n !== scans) return;
      projects.value = found;
      status.value = "ready";
    } catch (failure) {
      if (n !== scans) return;
      projects.value = [];
      error.value = message(failure);
      status.value = "error";
    }
  }
  watch(current, () => void refresh(), { immediate: true });

  async function add() {
    try {
      const m = await glue;
      let folder: LocalFolder;
      if (m) {
        const path = await m.pickFolder();
        if (!path) return;
        const existing = folders.value.find((f) => f.path === path);
        if (existing) return show(existing.id);
        folder = { id: crypto.randomUUID(), name: nameOf(path), path };
      } else {
        const dir = await pickDirectory();
        if (!dir) return;
        for (const known of folders.value) {
          const other = await loadHandle(known.id).catch(() => undefined);
          if (other && (await other.isSameEntry(dir))) return show(known.id);
        }
        folder = { id: crypto.randomUUID(), name: dir.name };
        await storeHandle(folder.id, dir);
      }
      setFolders([...folders.value, folder]);
      show(folder.id);
    } catch (failure) {
      options.notify(`Couldn't add the folder: ${message(failure)}`);
    }
  }

  async function remove(id: string) {
    setFolders(folders.value.filter((folder) => folder.id !== id));
    if (space.value === id) show("mycel");
    if (!desktop) await storeHandle(id, null).catch(() => undefined);
  }

  async function allow() {
    const folder = current.value;
    if (!folder) return;
    if (await handle(folder.id, true)) await refresh();
    else options.notify(`Mycel wasn't allowed to open ${folder.name}`);
  }

  async function open(project: LocalProject) {
    const folder = current.value;
    if (!folder) return;
    if (project.path) {
      await options.desktop.openProject(project.path);
      return;
    }
    const dir = await handle(folder.id, true);
    const web = options.webFiles();
    if (!dir || !web) {
      options.notify(`Mycel can't open files in ${folder.name} right now`);
      return;
    }
    await web.open(folder.id, folder.name, dir, project.rel);
  }

  async function exportProject(name: string, source: string, files: readonly ProjectFile[]) {
    const m = await glue;
    const writes = [{ path: "main.typ", data: new TextEncoder().encode(source) }, ...files];
    if (m) {
      const dir = await m.pickFolder();
      if (!dir) return undefined;
      // Writing main.typ claims the name: it fails where a project is already.
      const [main, ...rest] = writes;
      const project = await freeName(name, (candidate) => m.writeNewInFolder(dir, `${candidate}/main.typ`, main!.data));
      for (const file of rest) await m.writeNewInFolder(dir, `${project}/${file.path}`, file.data);
      return project;
    }
    const dir = await pickDirectory();
    if (!dir) return undefined;
    const project = await freeName(name, async (candidate) => !(await readFileAt(dir, `${candidate}/main.typ`)));
    for (const file of writes) await writeFileAt(dir, `${project}/${file.path}`, file.data);
    return project;
  }

  async function reveal(project: LocalProject) {
    if (project.path) await options.desktop.revealPath(project.path);
  }

  return { supported, folders, space, current, projects, status, error, show, add, remove, refresh, allow, open, reveal, handle, exportProject };
}
