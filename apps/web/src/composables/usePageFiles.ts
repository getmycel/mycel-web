/**
 * The open page's project files (images, bibliographies, chapters): kept as
 * content-addressed assets with a path → key map in the page's Yjs document,
 * mirrored into the engine with "files" messages, and shown in the editor
 * through object URLs.
 */
import type { ImageAttrs } from "@mycel/editor";
import { type AssetStore, type OpenPage, freePath, indexedDbAssets, isProjectPath, memoryAssets } from "@mycel/store";
import type { ProjectFile, ToWorker } from "../protocol";

export interface PageFilesOptions {
  send(message: ToWorker): void;
  /** The files changed after the page was opened (paste, drop, pick): compile again. */
  changed(): void;
  /** Benchmarks keep everything in memory. */
  inMemory?: boolean;
}

export interface PageFiles {
  /** Start mirroring `page`'s files; resolves once the engine has been sent them. */
  attach(page: OpenPage): Promise<void>;
  /** Stop mirroring and release the object URLs. */
  detach(): void;
  /** A URL showing project file `path` in the editor, if the page has it. */
  resolve(path: string): Promise<string | undefined>;
  /** Store image files under `assets/`; returns the images to insert. */
  addImages(files: readonly File[]): Promise<ImageAttrs[]>;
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
  const assets: AssetStore = options.inMemory ? memoryAssets() : indexedDbAssets();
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

  async function attach(next: OpenPage) {
    detach();
    page = next;
    const onChange = () => {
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

  async function store(data: Uint8Array<ArrayBuffer>) {
    const key = await assets.put(data);
    loaded.set(key, Promise.resolve(data));
    return key;
  }

  async function addImages(files: readonly File[]) {
    const of = page;
    if (!of) return [];
    const images: ImageAttrs[] = [];
    for (const file of files) {
      const key = await store(new Uint8Array(await file.arrayBuffer()));
      if (of !== page) return [];
      // Screenshots arrive as "image.png"; a name without an extension gets one from the type.
      const name = /\.[a-z0-9]+$/i.test(file.name) ? file.name : `${file.name || "image"}.${EXTENSIONS[file.type] ?? "png"}`;
      const path = freePath(of.files, name, key);
      of.files.set(path, key);
      images.push({ src: path });
    }
    await synced;
    return images;
  }

  async function addFiles(files: readonly ProjectFile[]) {
    const of = page;
    if (!of) return;
    const keyed = await Promise.all(
      files.filter((file) => isProjectPath(file.path)).map(async (file) => ({ path: file.path, key: await store(file.data) })),
    );
    if (of !== page) return;
    // One transaction: one engine update for the whole folder.
    of.doc.transact(() => {
      for (const { path, key } of keyed) of.files.set(path, key);
    });
    await synced;
  }

  async function list() {
    return page ? current(page) : [];
  }

  return { attach, detach, resolve, addImages, addFiles, list };
}
