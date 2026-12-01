/**
 * The workspace's library: Typst packages uploaded as "My templates"
 * (`@local/name:version`) and font files, both available to every page.
 *
 * Bytes live in the asset store, entries in the workspace index. Every
 * engine (one per editor pane) gets every package and font once: when it
 * connects, when the workspace opens (`attach`) and whenever one is added,
 * from any tab or device that syncs the index.
 */
import type { AssetStore, LibraryFont, LibraryPackage, Workspace } from "@mycel/store";
import { shallowRef, type ShallowRef } from "vue";
import type { ToWorker } from "../protocol";
import { fontFamilyName } from "../utils/fontName";
import { planPackage, tarGz } from "../utils/packages";
import { type ImportEntry, MAX_FILE_BYTES, expandZips } from "../utils/projectFiles";

/** Font files Typst reads (WOFF is web-only and isn't supported). */
export const FONT_ACCEPT = ".ttf,.otf,.ttc,.otc";

export interface Library {
  packages: ShallowRef<readonly LibraryPackage[]>;
  fonts: ShallowRef<readonly LibraryFont[]>;
  /** Thumbnail object URLs by package spec. */
  thumbnails: ShallowRef<ReadonlyMap<string, string>>;
  /** Start following `ws`'s library and load it into the engines; resolves once sent. */
  attach(ws: Workspace): Promise<void>;
  /**
   * Keep an engine supplied with the library (`send` is its connection).
   * `ready` resolves once it has been sent what the library has now, so
   * renders sent after that can use it.
   */
  connect(send: (message: ToWorker) => void): LibraryConnection;
  /**
   * Store a package from picked files (a folder or a `.zip`) and add it to
   * the library, replacing the same name and version.
   *
   * @throws When the files aren't a Typst package (see `planPackage`).
   */
  uploadPackage(picked: readonly ImportEntry[]): Promise<{ pkg: LibraryPackage; skipped: number }>;
  /** Store font files and add them to the library; returns how many were added. */
  uploadFonts(files: readonly File[]): Promise<number>;
  removePackage(spec: string): void;
  removeFont(key: string): void;
  dispose(): void;
}

export interface LibraryConnection {
  ready: Promise<void>;
  /** Stop sending to the engine (it is closing). */
  disconnect(): void;
}

export interface LibraryOptions {
  assets: AssetStore;
}

/** An engine the library is sent to, and what it already has. */
interface Target {
  send(message: ToWorker): void;
  packages: Set<string>;
  fonts: Set<string>;
}

const isFontFile = (name: string) => /\.(ttf|otf|ttc|otc)$/i.test(name);

/**
 * Let the editor use an uploaded font too (headings set in the template's
 * font): registered under the family name inside the file, which is the name
 * Typst knows it by. Weight and style come from the file name.
 */
function addToPage(fileName: string, bytes: Uint8Array<ArrayBuffer>) {
  const family = fontFamilyName(bytes);
  if (!family || typeof FontFace === "undefined") return;
  const name = fileName.toLowerCase();
  const weight = /black|heavy/.test(name) ? "900" : /extrabold/.test(name) ? "800" : /semibold|demi/.test(name) ? "600" : /bold/.test(name) ? "700" : /light/.test(name) ? "300" : "400";
  const style = /italic|oblique/.test(name) ? "italic" : "normal";
  const face = new FontFace(family, bytes.slice().buffer, { weight, style });
  void face.load().then((loaded) => document.fonts.add(loaded), () => {});
}

export function useLibrary({ assets }: LibraryOptions): Library {
  const packages = shallowRef<readonly LibraryPackage[]>([]);
  const fonts = shallowRef<readonly LibraryFont[]>([]);
  const thumbnails = shallowRef<ReadonlyMap<string, string>>(new Map());
  let workspace: Workspace | undefined;
  let stop: (() => void) | undefined;
  const targets = new Set<Target>();
  /** Fonts registered with the page for the editor (once, whatever the engines). */
  const pageFonts = new Set<string>();
  /** One engine update at a time, so nothing is sent twice. */
  let syncing: Promise<void> = Promise.resolve();

  async function refreshThumbnails(list: readonly LibraryPackage[]) {
    const next = new Map<string, string>();
    for (const pkg of list) {
      const known = thumbnails.value.get(pkg.spec);
      if (known) next.set(pkg.spec, known);
      else if (pkg.thumbnail) {
        const asset = await assets.get(pkg.thumbnail).catch(() => undefined);
        if (asset) next.set(pkg.spec, URL.createObjectURL(new Blob([asset.bytes])));
      }
    }
    for (const [spec, url] of thumbnails.value) if (!next.has(spec)) URL.revokeObjectURL(url);
    thumbnails.value = next;
  }

  /** Send an engine the packages and fonts it doesn't have yet. */
  async function loadIntoEngine(ws: Workspace | undefined, target: Target) {
    const message: Extract<ToWorker, { type: "library" }> = { type: "library", packages: [], fonts: [] };
    for (const pkg of ws?.packages() ?? []) {
      if (target.packages.has(pkg.spec)) continue;
      const asset = await assets.get(pkg.archive).catch(() => undefined);
      // Copies: posting to a worker may transfer the bytes.
      if (asset) message.packages.push({ spec: pkg.spec, archive: asset.bytes.slice() });
      target.packages.add(pkg.spec);
    }
    for (const font of ws?.fonts() ?? []) {
      if (target.fonts.has(font.key)) continue;
      const asset = await assets.get(font.key).catch(() => undefined);
      if (asset) {
        message.fonts.push({ key: font.key, data: asset.bytes.slice() });
        if (!pageFonts.has(font.key)) addToPage(font.fileName, asset.bytes);
        pageFonts.add(font.key);
      }
      target.fonts.add(font.key);
    }
    // Sent even when empty: it keeps the order with renders sent after it.
    if (targets.has(target)) target.send(message);
  }

  function update(ws: Workspace): Promise<void> {
    packages.value = ws.packages();
    fonts.value = ws.fonts();
    syncing = syncing.then(async () => {
      for (const target of [...targets]) await loadIntoEngine(ws, target);
      await refreshThumbnails(packages.value);
    });
    return syncing;
  }

  function connect(send: (message: ToWorker) => void): LibraryConnection {
    const target: Target = { send, packages: new Set(), fonts: new Set() };
    targets.add(target);
    // A failed read leaves the package out; the engine still gets the message.
    syncing = syncing.then(() => loadIntoEngine(workspace, target)).catch(() => undefined);
    return { ready: syncing, disconnect: () => void targets.delete(target) };
  }

  async function attach(ws: Workspace) {
    stop?.();
    workspace = ws;
    stop = ws.observeLibrary(() => void update(ws));
    await update(ws);
  }

  async function uploadPackage(picked: readonly ImportEntry[]) {
    const ws = workspace;
    if (!ws) throw new Error("the workspace isn't open yet");
    const plan = await planPackage(await expandZips(picked));
    const files = await Promise.all(plan.files.map(async (f) => ({ path: f.path, data: await f.entry.read() })));
    const archive = await assets.put(tarGz(files));
    const thumbnail = plan.thumbnail ? await assets.put(await plan.thumbnail.read()) : null;
    // A re-upload of the same version replaces it: the engines must load it again.
    for (const target of targets) target.packages.delete(plan.spec);
    const pkg = ws.addPackage({
      spec: plan.spec,
      name: plan.manifest.name,
      version: plan.manifest.version,
      description: plan.manifest.description,
      archive,
      thumbnail,
      isTemplate: plan.manifest.template !== null,
    });
    await syncing;
    return { pkg, skipped: plan.skipped };
  }

  async function uploadFonts(files: readonly File[]) {
    const ws = workspace;
    if (!ws) throw new Error("the workspace isn't open yet");
    let added = 0;
    for (const file of files) {
      if (!isFontFile(file.name) || file.size > MAX_FILE_BYTES) continue;
      const key = await assets.put(new Uint8Array(await file.arrayBuffer()));
      ws.addFont(key, file.name);
      added++;
    }
    await syncing;
    return added;
  }

  return {
    packages,
    fonts,
    thumbnails,
    attach,
    connect,
    uploadPackage,
    uploadFonts,
    removePackage: (spec) => workspace?.removePackage(spec),
    removeFont: (key) => workspace?.removeFont(key),
    dispose() {
      stop?.();
      targets.clear();
      for (const url of thumbnails.value.values()) URL.revokeObjectURL(url);
      thumbnails.value = new Map();
    },
  };
}
