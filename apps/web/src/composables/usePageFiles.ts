/**
 * The open page's project files (images, bibliographies, chapters): kept as
 * content-addressed assets with a path → key map in the page's Yjs document,
 * mirrored into the engine with "files" messages, and shown in the editor
 * through object URLs.
 */
import type { ImageAttrs } from "@mycel/editor";
import {
  type AssetStore,
  type OpenPage,
  type Workspace,
  freePath,
  isProjectPath,
  memoryAssets,
} from "@mycel/store";
import { shallowRef, type ShallowRef } from "vue";
import type { ProjectFile, ToWorker } from "../protocol";
import { localStores } from "../storage";

export interface PageFilesOptions {
  send(message: ToWorker): void;
  /** The files changed after the page was opened (paste, drop, pick): compile again. */
  changed(): void;
  /** The workspace, which knows which stored files pages still refer to. */
  workspace(): Workspace | undefined;
  /** Benchmarks keep everything in memory. */
  inMemory?: boolean;
}

/** One of the open page's files: its project path and asset key. */
export interface PageFileEntry {
  path: string;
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
  /** Every file of the open page, for export. */
  list(): Promise<ProjectFile[]>;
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

  async function current(of: OpenPage): Promise<ProjectFile[]> {
    const entries = [...of.files.entries()];
    const files = await Promise.all(entries.map(async ([path, key]) => ({ path, data: await bytes(key) })));
    return files.filter((file): file is ProjectFile => !!file.data && isProjectPath(file.path));
  }

  async function sync(of: OpenPage) {
    const n = ++syncs;
    const files = await current(of);
    if (n !== syncs || of !== page) return;
    // Copies: the cached bytes stay usable (posting may transfer them).
    options.send({ type: "files", files: files.map((file) => ({ path: file.path, data: file.data.slice() })) });
  }

  function list(of: OpenPage) {
    entries.value = [...of.files.entries()]
      .map(([path, key]) => ({ path, key }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  async function attach(next: OpenPage) {
    detach();
    page = next;
    list(next);
    const onChange = () => {
      list(next);
      synced = sync(next);
      void synced.then(() => next === page && options.changed());
    };
    next.files.observe(onChange);
    stopObserving = () => next.files.unobserve(onChange);
    synced = sync(next);
    await synced;
  }

  function detach() {
    stopObserving?.();
    stopObserving = undefined;
    page = undefined;
    entries.value = [];
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  }

  async function resolve(path: string) {
    const of = page;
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
      const path = await store(data, (key) => {
        if (of !== page) return undefined;
        // Screenshots arrive as "image.png"; an image without an extension gets one from its type.
        const name =
          /\.[a-z0-9]+$/i.test(file.name) || !EXTENSIONS[file.type]
            ? file.name
            : `${file.name || "image"}.${EXTENSIONS[file.type]}`;
        const free = freePath(of.files, name, key);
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
    const keyed = await Promise.all(
      files
        .filter((file) => isProjectPath(file.path))
        .map(async (file) => {
          const key = await assets.put(file.data);
          loaded.set(key, Promise.resolve(file.data));
          return { path: file.path, key };
        }),
    );
    for (const { key } of keyed) storing.add(key);
    try {
      if (of !== page) return;
      // One transaction: one engine update for the whole folder.
      of.doc.transact(() => {
        for (const { path, key } of keyed) of.files.set(path, key);
      });
    } finally {
      for (const { key } of keyed) storing.delete(key);
    }
    await synced;
  }

  async function read(path: string) {
    const key = page?.files.get(path);
    return key ? bytes(key) : undefined;
  }

  /** One collection at a time; a second request runs after the first. */
  let collecting: Promise<number> = Promise.resolve(0);

  function collect() {
    // A failed collection doesn't stop later ones.
    collecting = collecting.catch(() => 0).then(async () => {
      const workspace = options.workspace();
      if (!workspace) return 0;
      const deleted = await workspace.collectAssets(assets, storing);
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
      for (const path of paths) of.files.delete(path);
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
    remove,
    collect,
    list: listFiles,
  };
}
