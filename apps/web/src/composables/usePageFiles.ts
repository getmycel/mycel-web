/**
 * The open page's project files. Binary files (images) are content-addressed
 * assets with a path → key map in the page's Yjs document; text files
 * (chapters, bibliographies, data) are `Y.Text` sources in the same document.
 * Both are mirrored into the engine with "files" messages, and images are
 * shown in the editor through object URLs.
 */
import { type ImageAttrs, fragmentToJson } from "@mycel/editor";
import type { BlockDoc } from "@mycel/engine";
import {
  type AssetStore,
  type OpenPage,
  type Workspace,
  freePath,
  isBlockSource,
  isProjectPath,
  memoryAssets,
  moveTextAssets,
  newSource,
  sourceText,
} from "@mycel/store";
import { reactive, shallowRef, type ShallowRef } from "vue";
import type * as Y from "yjs";
import type { EngineFile, ProjectFile, ToWorker } from "../protocol";
import { localStores } from "../storage";

export interface PageFilesOptions {
  send(message: ToWorker): void;
  /** The files changed after the page was opened (paste, drop, pick, an edit): compile again. */
  changed(): void;
  /** Serialize a chapter's blocks as Typst, for exports and saving. */
  serialize(doc: BlockDoc): Promise<string>;
  /** The workspace, which knows which stored files pages still refer to. */
  workspace(): Workspace | undefined;
  /** Asset keys the device's other workspaces use (one store holds every workspace's bytes). */
  otherAssets?(): Promise<Set<string>>;
  /** Benchmarks keep everything in memory. */
  inMemory?: boolean;
}

/** One of the open page's files. */
export interface PageFileEntry {
  path: string;
  /** An editable text file (`OpenPage.sources`) or stored bytes (`OpenPage.files`). */
  kind: "source" | "asset";
  /** Identifies the content for caches: the asset key, or `source:<path>` for a source. */
  key: string;
}

export interface PageFiles {
  /** The open page's files, sorted by path; empty without a page. */
  entries: ShallowRef<readonly PageFileEntry[]>;
  /** Start mirroring `page`'s files; resolves once the engine has been sent them. */
  attach(page: OpenPage): Promise<void>;
  /** Stop mirroring and release the object URLs. */
  detach(): void;
  /** A URL showing project file `path` in the editor, if the page has it. */
  resolve(path: string): Promise<string | undefined>;
  /**
   * Add `text` at the end of text file `path` (after a blank line), creating
   * the file if the page has none. Edits the file in place, so collaborators'
   * edits merge.
   */
  appendText(path: string, text: string): Promise<void>;
  /** Store image files under `assets/`; returns the images to insert. */
  addImages(files: readonly File[]): Promise<ImageAttrs[]>;
  /** Store any files under `assets/`; returns their project paths. */
  addUploads(files: readonly File[]): Promise<string[]>;
  /** The bytes of project file `path`, if the page has it. */
  read(path: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
  /** Take files off the open page, then delete stored bytes no page uses. */
  remove(paths: readonly string[]): Promise<void>;
  /** Delete stored bytes no page refers to any more; returns how many. */
  collect(): Promise<number>;
  /** Store files at the given paths (an opened folder, a template starter). Unsafe paths are skipped. */
  addFiles(files: readonly ProjectFile[]): Promise<void>;
  /** Every file of the open page, for export (block chapters serialized). */
  list(): Promise<ProjectFile[]>;
  /**
   * The chapter the editor shows as blocks (`null`: the main document). Its
   * edits reach the engine with each render, so this stops sending it; the
   * chapter it leaves is sent again as an ordinary file.
   */
  setShown(path: string | null): void;
}

/** MIME types for object URLs; `<img>` needs the SVG one. */
const IMAGE_TYPES: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};
/** File extensions for pasted images, which often have no useful name. */
const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

/**
 * The origin of transactions that change how a file is kept without changing
 * what it says (a chapter's text turned into blocks): not an edit.
 */
export const CONVERTING = Symbol("converting a page file");

/**
 * Pages whose files (not their main document) were edited in this session
 * since `markFilesSaved`: a page linked to a file on disk has unsaved
 * changes then. Shared by every pane; edits from other devices don't count.
 */
const editedPages = reactive(new Set<string>());

/** Whether page `id`'s files have edits not yet saved to disk. */
export const filesEdited = (id: string) => editedPages.has(id);

/** Page `id`'s files were just saved to disk or loaded from it. */
export function markFilesSaved(id: string) {
  editedPages.delete(id);
}

/** Whether a transaction is an edit made here (not a sync, not a conversion). */
const isLocalEdit = (transaction: Y.Transaction) => transaction.local && transaction.origin !== CONVERTING;

const typeOf = (path: string) => IMAGE_TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "";

export function usePageFiles(options: PageFilesOptions): PageFiles {
  const assets: AssetStore = options.inMemory ? memoryAssets() : localStores().assets;
  const entries = shallowRef<readonly PageFileEntry[]>([]);
  /** Keys stored but not yet in a page's map: collection must keep them. */
  const storing = new Set<string>();
  /** Bytes by asset key, loaded once per session. */
  const loaded = new Map<string, Promise<Uint8Array<ArrayBuffer> | undefined>>();
  /** Object URLs by asset key, for the open page; revoked on detach. */
  const urls = new Map<string, string>();
  let page: OpenPage | undefined;
  let stopObserving: (() => void) | undefined;
  /** Each sync's number; a slower, older one must not overwrite a newer one. */
  let syncs = 0;
  /** The latest sync; adding files waits for it, so the next render has them. */
  let synced: Promise<void> = Promise.resolve();

  function bytes(key: string) {
    let found = loaded.get(key);
    if (!found) {
      found = assets.get(key).then((asset) => asset?.bytes);
      loaded.set(key, found);
      // A miss may be a write still in flight; don't remember it.
      void found.then((data) => data || loaded.delete(key));
    }
    return found;
  }

  const encoder = new TextEncoder();
  /** A failed update is reported, and later ones still run. */
  const warnSync = (error: unknown) => console.warn("sending page files to the engine failed:", error);

  /** The bytes of project file `path` on page `of`: a source (a block chapter serialized) or an asset. */
  async function fileBytes(of: OpenPage, path: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
    const source = of.sources.get(path);
    if (source) {
      const text = isBlockSource(source) ? await options.serialize(fragmentToJson(source) as BlockDoc) : source.toString();
      return encoder.encode(text);
    }
    const key = of.files.get(path);
    return key ? bytes(key) : undefined;
  }

  /** Project file `path` as the engine gets it (block chapters as blocks); `undefined` if gone. */
  async function engineFile(of: OpenPage, path: string): Promise<EngineFile | undefined> {
    if (!isProjectPath(path)) return undefined;
    const source = of.sources.get(path);
    if (source) {
      return isBlockSource(source)
        ? { path, doc: fragmentToJson(source) as BlockDoc }
        : { path, data: encoder.encode(source.toString()) };
    }
    const key = of.files.get(path);
    const data = key ? await bytes(key) : undefined;
    // A copy: the cached bytes stay usable (posting may transfer them).
    return data ? { path, data: data.slice() } : undefined;
  }

  async function current(of: OpenPage): Promise<ProjectFile[]> {
    const paths = [...of.sources.keys(), ...of.files.keys()];
    const files = await Promise.all(paths.map(async (path) => ({ path, data: await fileBytes(of, path) })));
    return files.filter((file): file is ProjectFile => !!file.data && isProjectPath(file.path));
  }

  /** Send every file of `of` to the engine, replacing the previous page's. */
  async function syncAll(of: OpenPage) {
    const n = ++syncs;
    const files = await Promise.all([...of.sources.keys(), ...of.files.keys()].map((path) => engineFile(of, path)));
    if (n !== syncs || of !== page) return;
    options.send({ type: "files", files: files.filter((file): file is EngineFile => !!file) });
  }

  /** Send the current state of `paths` (changed, added or removed) to the engine. */
  async function syncPaths(of: OpenPage, paths: Iterable<string>) {
    const updates = await Promise.all(
      [...paths].filter((path) => path !== shown).map(async (path) => ({ path, file: (await engineFile(of, path)) ?? null })),
    );
    if (of !== page) return;
    for (const update of updates) options.send({ type: "file", ...update });
  }

  function list(of: OpenPage) {
    const sources = [...of.sources.keys()].map((path): PageFileEntry => ({ path, kind: "source", key: `source:${path}` }));
    const files = [...of.files.entries()].map(([path, key]): PageFileEntry => ({ path, kind: "asset", key }));
    entries.value = [...sources, ...files].sort((a, b) => a.path.localeCompare(b.path));
  }

  /** The chapter the editor shows: its edits reach the engine with renders, not from here. */
  let shown: string | null = null;
  /** Paths edited inside (typing in a source), sent together after a short pause. */
  const edited = new Set<string>();
  let editTimer: ReturnType<typeof setTimeout> | undefined;
  /** Edits inside sources wait this long, so a burst of typing is one engine update. */
  const EDIT_SYNC_MS = 150;

  function flushEdits(of: OpenPage) {
    clearTimeout(editTimer);
    editTimer = undefined;
    if (!edited.size) return;
    const paths = [...edited];
    edited.clear();
    synced = synced.then(() => syncPaths(of, paths)).catch(warnSync);
    void synced.then(() => of === page && options.changed());
  }

  async function attach(next: OpenPage) {
    detach();
    page = next;
    // Files added, replaced or removed: send just those at once.
    const onFiles = (event: Y.YMapEvent<string>) => {
      if (isLocalEdit(event.transaction)) editedPages.add(next.id);
      list(next);
      synced = synced.then(() => syncPaths(next, event.keysChanged)).catch(warnSync);
      void synced.then(() => next === page && options.changed());
    };
    const onSources = (events: Y.YEvent<Y.AbstractType<unknown>>[], transaction: Y.Transaction) => {
      if (isLocalEdit(transaction)) editedPages.add(next.id);
      let structural = false;
      for (const event of events) {
        if (event.target === next.sources) {
          structural = true;
          for (const key of (event as Y.YMapEvent<unknown>).keysChanged) edited.add(key);
        } else {
          // An edit inside one source: the first step of its path is its key.
          const key = event.path[0];
          if (typeof key === "string") edited.add(key);
        }
      }
      if (structural) {
        list(next);
        flushEdits(next);
      } else {
        clearTimeout(editTimer);
        editTimer = setTimeout(() => flushEdits(next), EDIT_SYNC_MS);
      }
    };
    // Text files of pages saved before sources existed become sources
    // first, so the engine and the file list see them only once.
    try {
      await moveTextAssets(next, assets);
    } catch (error) {
      console.warn("moving text files into sources failed:", error);
    }
    if (next !== page) return;
    list(next);
    next.files.observe(onFiles);
    next.sources.observeDeep(onSources);
    stopObserving = () => {
      next.files.unobserve(onFiles);
      next.sources.unobserveDeep(onSources);
      clearTimeout(editTimer);
      editTimer = undefined;
      edited.clear();
    };
    synced = syncAll(next);
    await synced;
  }

  function detach() {
    stopObserving?.();
    stopObserving = undefined;
    page = undefined;
    shown = null;
    entries.value = [];
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  }

  function setShown(path: string | null) {
    const left = shown;
    shown = path;
    // The chapter the editor leaves goes back to being an ordinary file.
    const of = page;
    if (left && left !== path && of) synced = synced.then(() => syncPaths(of, [left])).catch(warnSync);
  }

  /** Whether `path` is taken on page `of`, as a source or an asset. */
  const taken = (of: OpenPage) => (path: string) => of.sources.has(path) || of.files.has(path);

  async function resolve(path: string) {
    const of = page;
    // Only assets: the editor shows images, which are never sources.
    const key = of?.files.get(path);
    if (!of || !key) return undefined;
    const cached = urls.get(key);
    if (cached) return cached;
    const data = await bytes(key);
    if (!data || of !== page) return undefined;
    const url = urls.get(key) ?? URL.createObjectURL(new Blob([data], { type: typeOf(path) }));
    urls.set(key, url);
    return url;
  }

  /**
   * Store `data` and return its key. The key counts as in use (see
   * `storing`) until `then` has put it in a page's map.
   */
  async function store<T>(data: Uint8Array<ArrayBuffer>, then: (key: string) => T): Promise<T> {
    const key = await assets.put(data);
    loaded.set(key, Promise.resolve(data));
    storing.add(key);
    try {
      return then(key);
    } finally {
      storing.delete(key);
    }
  }

  async function addUploads(files: readonly File[]) {
    const of = page;
    if (!of) return [];
    const paths: string[] = [];
    for (const file of files) {
      const data = new Uint8Array(await file.arrayBuffer());
      // Screenshots arrive as "image.png"; an image without an extension gets one from its type.
      const name =
        /\.[a-z0-9]+$/i.test(file.name) || !EXTENSIONS[file.type]
          ? file.name
          : `${file.name || "image"}.${EXTENSIONS[file.type]}`;
      const text = sourceText(name, data);
      if (text !== undefined) {
        if (of !== page) return [];
        // Sources aren't content-addressed: an upload never reuses another file's path.
        const free = freePath(of.files, name, "", "assets", taken(of));
        of.sources.set(free, newSource(text));
        paths.push(free);
        continue;
      }
      const path = await store(data, (key) => {
        if (of !== page) return undefined;
        const free = freePath(of.files, name, key, "assets", (p) => of.sources.has(p));
        of.files.set(free, key);
        return free;
      });
      if (!path) return [];
      paths.push(path);
    }
    await synced;
    return paths;
  }

  async function addImages(files: readonly File[]) {
    return (await addUploads(files)).map((src): ImageAttrs => ({ src }));
  }

  async function addFiles(files: readonly ProjectFile[]) {
    const of = page;
    if (!of) return;
    const safe = files.filter((file) => isProjectPath(file.path));
    const texts = new Map<string, string>();
    for (const file of safe) {
      const text = sourceText(file.path, file.data);
      if (text !== undefined) texts.set(file.path, text);
    }
    const keyed = await Promise.all(
      safe
        .filter((file) => !texts.has(file.path))
        .map(async (file) => {
          const key = await assets.put(file.data);
          loaded.set(key, Promise.resolve(file.data));
          return { path: file.path, key };
        }),
    );
    for (const { key } of keyed) storing.add(key);
    try {
      if (of !== page) return;
      // One transaction: one engine update for the whole folder. A path is
      // a source or an asset, so setting one drops the other.
      of.doc.transact(() => {
        for (const [path, text] of texts) {
          of.files.delete(path);
          of.sources.set(path, newSource(text));
        }
        for (const { path, key } of keyed) {
          of.sources.delete(path);
          of.files.set(path, key);
        }
      });
    } finally {
      for (const { key } of keyed) storing.delete(key);
    }
    await synced;
  }

  async function read(path: string) {
    return page ? fileBytes(page, path) : undefined;
  }

  async function appendText(path: string, text: string) {
    const of = page;
    if (!of || !isProjectPath(path)) return;
    const source = of.sources.get(path);
    if (source && !isBlockSource(source)) {
      const before = source.toString();
      const gap = !before.trim() ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
      source.insert(source.length, `${gap}${text}\n`);
      return;
    }
    // A file kept as bytes (or none yet) becomes a text file with the addition.
    const key = of.files.get(path);
    const bytes = key ? await fileBytes(of, path) : undefined;
    const before = bytes ? new TextDecoder().decode(bytes).trimEnd() : "";
    await addFiles([{ path, data: encoder.encode(before ? `${before}\n\n${text}\n` : `${text}\n`) }]);
  }

  /** One collection at a time; a second request runs after the first. */
  let collecting: Promise<number> = Promise.resolve(0);

  function collect() {
    // A failed collection doesn't stop later ones.
    collecting = collecting.catch(() => 0).then(async () => {
      const workspace = options.workspace();
      if (!workspace) return 0;
      const others = (await options.otherAssets?.()) ?? new Set<string>();
      const deleted = await workspace.collectAssets(assets, [...storing, ...others]);
      if (deleted) {
        // Forget cached bytes and URLs of keys that are gone.
        const kept = new Set(await assets.keys());
        for (const key of loaded.keys()) if (!kept.has(key)) loaded.delete(key);
      }
      return deleted;
    });
    return collecting;
  }

  async function remove(paths: readonly string[]) {
    const of = page;
    if (!of) return;
    of.doc.transact(() => {
      for (const path of paths) {
        of.files.delete(path);
        of.sources.delete(path);
      }
    });
    await synced;
    await collect();
  }

  async function listFiles() {
    return page ? current(page) : [];
  }

  return {
    entries,
    attach,
    detach,
    resolve,
    addImages,
    addUploads,
    addFiles,
    read,
    appendText,
    remove,
    collect,
    list: listFiles,
    setShown,
  };
}
