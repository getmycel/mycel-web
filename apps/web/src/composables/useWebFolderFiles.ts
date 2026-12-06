/**
 * Pages that are working copies of a project in a local folder, in the
 * browser (File System Access, Chromium): what the desktop app does with
 * file links (`useDesktop`), with folder handles instead of paths. Opening
 * reads the project's main `.typ` and the files it refers to; Save writes
 * them back, asking before overwriting a file that changed on disk since
 * (by its modification time). The browser can't watch files, so outside
 * changes are only noticed at the next save.
 */
import { workspaceKey } from "../workspace-choice";
import { computed, shallowRef, type ComputedRef } from "vue";
import type { PaneHandle } from "../components/pane/context";
import type { ProjectFile } from "../protocol";
import { resolveIn } from "../utils/folderScan";
import { type DirectoryHandle, readFileAt, writeFileAt } from "../utils/webFolders";
import { filesEdited, markFilesSaved } from "./usePageFiles";
import type { WorkspaceState } from "./useWorkspace";

/** A page's link to a project in a local folder. */
interface WebLink {
  /** The folder's id (`useLocalFolders`). */
  folder: string;
  /** The main `.typ`, relative to the folder. */
  rel: string;
  /** The main document's Typst as last read or written (the page is unsaved while it differs). */
  saved: string;
  /** Each file's modification time when last read or written, by path relative to the folder. */
  modified: Record<string, number>;
}

export interface WebFolderFilesOptions {
  pane(): PaneHandle | undefined;
  workspace: WorkspaceState;
  /** The focused pane's main document as Typst. */
  serialize(): Promise<string>;
  /** Folder `id`'s handle, with access granted (asking if need be); `undefined` if it is gone. */
  handle(id: string): Promise<DirectoryHandle | undefined>;
  confirm(message: string, ok: string, title: string): Promise<boolean>;
  notify(text: string): void;
}

export interface WebFolderFiles {
  /** Whether the focused page is linked to a folder project and has unsaved changes. */
  dirty: ComputedRef<boolean>;
  /** Whether page `id` is a working copy of a folder project. */
  linked(id: string): boolean;
  /** Open project `rel` of folder `id` (named `folderName`) as a new page linked to it. */
  open(folderId: string, folderName: string, handle: DirectoryHandle, rel: string): Promise<void>;
  /** Save the focused page back to its folder. */
  save(): Promise<void>;
  /** Forget page `id`'s link (the page was closed or deleted). */
  forget(id: string): void;
}

const LINKS = workspaceKey("mycel:web-folder-links");
/** A document's references are followed this deep through `.typ` files. */
const FOLLOW_DEPTH = 8;
/** At most this many files are read for one project. */
const MAX_FILES = 500;

function loadLinks(): Record<string, WebLink> {
  try {
    return JSON.parse(localStorage.getItem(LINKS) ?? "{}") as Record<string, WebLink>;
  } catch {
    return {};
  }
}

const STRING = /"((?:[^"\\\n]|\\.)*)"/g;
const dirOf = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");

export function useWebFolderFiles(options: WebFolderFilesOptions): WebFolderFiles {
  const links = shallowRef(loadLinks());
  function store(next: Record<string, WebLink>) {
    links.value = next;
    try {
      localStorage.setItem(LINKS, JSON.stringify(next));
    } catch {
      options.notify("Couldn't remember which folder this page is saved to");
    }
  }
  const setLink = (id: string, link: WebLink | undefined) => {
    const next = { ...links.value };
    if (link) next[id] = link;
    else delete next[id];
    store(next);
  };

  const dirty = computed(() => {
    const pane = options.pane();
    const id = pane?.documents.pageId.value;
    const link = id ? links.value[id] : undefined;
    if (!pane || !id || !link) return false;
    if (filesEdited(id)) return true;
    return pane.engine.source.value !== "" && pane.engine.source.value !== link.saved;
  });

  /**
   * The files project `rel` refers to (string literals naming files next to
   * it, through included `.typ` files), relative to the main file's folder.
   */
  async function readProject(handle: DirectoryHandle, rel: string) {
    const main = await readFileAt(handle, rel);
    if (!main) throw new Error(`${rel} isn't there any more`);
    const root = dirOf(rel);
    const decoder = new TextDecoder();
    const files: ProjectFile[] = [];
    const modified: Record<string, number> = { [rel]: main.modified };
    const seen = new Set([rel]);
    const queue: { rel: string; text: string; depth: number }[] = [{ rel, text: decoder.decode(main.data), depth: 0 }];
    while (queue.length && files.length < MAX_FILES) {
      const { rel: from, text, depth } = queue.shift()!;
      for (const [, literal] of text.matchAll(STRING)) {
        if (!literal || literal.startsWith("@") || !literal.includes(".")) continue;
        const target = resolveIn(dirOf(from), literal);
        // Only files under the main file's folder: they are the page's files.
        if (!target || seen.has(target) || (root && !target.startsWith(`${root}/`))) continue;
        seen.add(target);
        const found = await readFileAt(handle, target).catch(() => undefined);
        if (!found) continue;
        files.push({ path: root ? target.slice(root.length + 1) : target, data: found.data });
        modified[target] = found.modified;
        if (target.toLowerCase().endsWith(".typ") && depth < FOLLOW_DEPTH) {
          queue.push({ rel: target, text: decoder.decode(found.data), depth: depth + 1 });
        }
      }
    }
    return { source: decoder.decode(main.data), files, modified };
  }

  async function open(folderId: string, folderName: string, handle: DirectoryHandle, rel: string) {
    const pane = options.pane();
    if (!pane) return;
    // Already open: switch to it.
    const existing = Object.entries(links.value).find(([id, link]) => link.folder === folderId && link.rel === rel);
    if (existing && options.workspace.get(existing[0])) {
      await pane.documents.open(existing[0]);
      return;
    }
    try {
      const project = await readProject(handle, rel);
      const name = rel.slice(rel.lastIndexOf("/") + 1);
      const title = name === "main.typ" ? (dirOf(rel).split("/").pop() || folderName) : name.slice(0, -4);
      const id = await pane.documents.createPage(title);
      if (!id) return;
      await pane.pageFiles.addFiles(project.files);
      await pane.documents.importInto(id, project.source);
      setLink(id, { folder: folderId, rel, saved: await options.serialize(), modified: project.modified });
      markFilesSaved(id);
      options.workspace.setFile(id, `${folderName}/${rel}`);
      options.notify(`Opened ${name}`);
    } catch (error) {
      options.notify(`Couldn't open ${rel}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function save() {
    const pane = options.pane();
    const id = pane?.documents.pageId.value;
    const link = id ? links.value[id] : undefined;
    if (!pane || !id || !link) return;
    try {
      const handle = await options.handle(link.folder);
      if (!handle) {
        options.notify("Not saved: Mycel can't reach that folder. Add it again from the sidebar");
        return;
      }
      const source = await options.serialize();
      if (pane.documents.pageId.value !== id) return;
      const root = dirOf(link.rel);
      const encoder = new TextEncoder();
      const writes = [
        { rel: link.rel, data: encoder.encode(source) },
        ...(await pane.pageFiles.list()).map((file) => ({ rel: root ? `${root}/${file.path}` : file.path, data: file.data })),
      ];
      // Changed on disk since read or written (or there but never read): ask first.
      const changed: string[] = [];
      for (const write of writes) {
        const now = await readFileAt(handle, write.rel);
        if (now && now.modified !== link.modified[write.rel]) changed.push(write.rel);
      }
      if (changed.length) {
        const overwrite = await options.confirm(
          `${changed.join(", ")} changed on disk since Mycel last read or saved ${changed.length === 1 ? "it" : "them"}. Overwrite with this page?`,
          "Overwrite",
          "Files changed on disk",
        );
        if (!overwrite) {
          options.notify("Not saved: files changed on disk");
          return;
        }
      }
      const modified = { ...link.modified };
      for (const write of writes) modified[write.rel] = await writeFileAt(handle, write.rel, write.data);
      setLink(id, { ...link, saved: source, modified });
      markFilesSaved(id);
      options.notify(`Saved ${link.rel.slice(link.rel.lastIndexOf("/") + 1)}`);
    } catch (error) {
      options.notify(`Couldn't save: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    dirty,
    linked: (id) => !!links.value[id],
    open,
    save,
    forget: (id) => setLink(id, undefined),
  };
}
