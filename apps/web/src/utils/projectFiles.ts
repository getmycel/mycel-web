/**
 * Importing `.typ` files, folders and zips, and exporting a page back as
 * `.typ` (or a `.zip` with its files). Pure helpers; the document session
 * does the storing and importing.
 */
import { isProjectPath } from "@mycel/store";
import { strToU8, unzipSync, type Zippable, zipSync } from "fflate";
import type { ProjectFile } from "../protocol";

/** Files bigger than this aren't kept with a page (a stray video in a folder). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** An import stops unpacking a zip beyond this many bytes in all (zip bombs). */
export const MAX_IMPORT_BYTES = 200 * 1024 * 1024;
/** Files a document may use (bibliography, data, images), offered beside it in a chooser. */
const DOCUMENT_FILES = ".bib,.yml,.yaml,.csv,.json,.toml,.txt,.xml,.svg,image/*";

/**
 * What the chooser offers for each kind of import. MIME types sit beside
 * the extensions for Android's chooser, which filters by type.
 */
export const IMPORT_ACCEPT = {
  /** A Typst document, a `.mycel` file or a `.zip`, with the files it uses. */
  typst: `.typ,.mycel,.zip,${DOCUMENT_FILES}`,
  /** A Word document, converted. */
  word: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  /** Markdown, converted, with the images it shows. */
  markdown: ".md,.markdown,text/markdown,image/*",
} as const;

/** Folders that are never project files. */
const SKIPPED_DIRS = new Set([".git", "node_modules", ".DS_Store", "__MACOSX"]);

/**
 * One file to import, from a file chooser, a folder, a zip or a drop.
 * `path` is relative to what was imported, with `/` separators; a folder's
 * files start with the folder's name (`thesis/main.typ`).
 */
export interface ImportEntry {
  path: string;
  size: number;
  read(): Promise<Uint8Array<ArrayBuffer>>;
}

/** Entries for files from a chooser (folders give `webkitRelativePath`). */
export function entriesFromFiles(files: readonly File[]): ImportEntry[] {
  return files.map((file) => ({
    path: file.webkitRelativePath || file.name,
    size: file.size,
    read: async () => new Uint8Array(await file.arrayBuffer()),
  }));
}

/**
 * Unpack `.zip` entries into their files. A zip whose files don't all sit
 * in one top folder gets its own name as that folder, so the page is named
 * after the zip either way. Entries past the size limits are left out.
 */
export async function expandZips(entries: readonly ImportEntry[]): Promise<ImportEntry[]> {
  const out: ImportEntry[] = [];
  let total = 0;
  for (const entry of entries) {
    const lower = entry.path.toLowerCase();
    const bundle = lower.endsWith(".mycel");
    if (!bundle && !lower.endsWith(".zip")) {
      out.push(entry);
      continue;
    }
    const unpacked = unzipSync(await entry.read(), {
      filter: (file) => {
        const skipped = file.name.split("/").some((part) => SKIPPED_DIRS.has(part));
        if (skipped || file.name.endsWith("/") || file.originalSize > MAX_FILE_BYTES) return false;
        total += file.originalSize;
        return total <= MAX_IMPORT_BYTES;
      },
    });
    // A .mycel file's manifest and its own folder (the thumbnail) describe the
    // file; they aren't the page's files.
    if (bundle) {
      delete unpacked[BUNDLE_MANIFEST];
      for (const name of Object.keys(unpacked)) if (name.startsWith(BUNDLE_OWN_DIR)) delete unpacked[name];
    }
    const names = Object.keys(unpacked);
    const tops = new Set(names.map((name) => (name.includes("/") ? name.slice(0, name.indexOf("/")) : "")));
    const prefix = tops.size === 1 && !tops.has("") ? "" : `${stem(basename(entry.path))}/`;
    for (const name of names) {
      const data = unpacked[name] as Uint8Array<ArrayBuffer>;
      out.push({ path: `${prefix}${name}`, size: data.byteLength, read: async () => data });
    }
  }
  return out;
}

/** The manifest at the top of a `.mycel` file. */
export const BUNDLE_MANIFEST = "mycel.json";
/** A `.mycel` file's own folder: Mycel's data about the file, not the document's files. */
const BUNDLE_OWN_DIR = ".mycel/";
/** Where a `.mycel` file keeps its preview image (a PNG of page 1), when it has one. */
export const BUNDLE_THUMBNAIL = `${BUNDLE_OWN_DIR}thumbnail.png`;

/** A package to bundle, with its files relative to its own folder. */
export interface BundledPackage {
  spec: string;
  files: readonly { path: string; data: Uint8Array }[];
}

/** `@preview/charged-ieee:0.1.4` → `packages/preview/charged-ieee/0.1.4` (`typst --package-path` layout). */
export function bundledPackageDir(spec: string): string | undefined {
  const match = /^@([\w-]+)\/([\w-]+):([\w.+-]+)$/.exec(spec);
  return match ? `packages/${match[1]}/${match[2]}/${match[3]}` : undefined;
}

/**
 * A page as one `.mycel` file, like a `.docx`: a zip with `main.typ`, the
 * page's files at their paths, every package the document uses under
 * `packages/<namespace>/<name>/<version>/` (so `typst compile
 * --package-path packages main.typ` works offline after unzipping) and a
 * `mycel.json` manifest. Packages the page already carries aren't repeated.
 * With `thumbnail` (a PNG of page 1, `pageThumbnail`), it is stored as
 * `.mycel/thumbnail.png` and named in the manifest. `.mycel/` is Mycel's own
 * folder: never the document's files, in either direction.
 */
export function exportBundle(
  title: string | undefined,
  source: string,
  files: readonly ProjectFile[],
  packages: readonly BundledPackage[],
  thumbnail?: Uint8Array,
): { name: string; type: string; bytes: Uint8Array<ArrayBuffer> } {
  const name = fileStem(title);
  const entries: Zippable = { "main.typ": strToU8(source) };
  for (const file of files) {
    if (file.path !== "main.typ" && file.path !== BUNDLE_MANIFEST && !file.path.startsWith(BUNDLE_OWN_DIR)) {
      entries[file.path] = file.data;
    }
  }
  const specs: string[] = [];
  for (const pkg of packages) {
    const dir = bundledPackageDir(pkg.spec);
    if (!dir) continue;
    specs.push(pkg.spec);
    if (Object.keys(entries).some((path) => path.startsWith(`${dir}/`))) continue;
    for (const file of pkg.files) entries[`${dir}/${file.path}`] = file.data;
  }
  // Stored, not deflated: a PNG barely shrinks, and readers (file-manager
  // thumbnailers, a future Quick Look extension) then need no inflate.
  if (thumbnail) entries[BUNDLE_THUMBNAIL] = [thumbnail, { level: 0 }];
  const manifest = {
    format: "mycel",
    version: 1,
    main: "main.typ",
    title: title ?? name,
    packages: specs,
    ...(thumbnail ? { thumbnail: BUNDLE_THUMBNAIL } : {}),
  };
  entries[BUNDLE_MANIFEST] = strToU8(`${JSON.stringify(manifest, null, 2)}\n`);
  return { name: `${name}.mycel`, type: "application/vnd.mycel+zip", bytes: zipSync(entries) as Uint8Array<ArrayBuffer> };
}

/**
 * A `.mycel` file's contents: its main source (`mycel.json`'s `main`, else
 * `main.typ`), its title and its other files (bundled packages included,
 * under `packages/`), ready to become a page.
 */
export function unpackBundle(fileName: string, bytes: Uint8Array): { title: string; source: string; files: ProjectFile[] } {
  const entries = unzipSync(bytes);
  let manifest: { main?: unknown; title?: unknown } = {};
  try {
    const raw = entries[BUNDLE_MANIFEST];
    if (raw) manifest = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    // A broken manifest: fall back to the defaults.
  }
  const main = typeof manifest.main === "string" && entries[manifest.main] ? manifest.main : "main.typ";
  const files: ProjectFile[] = [];
  for (const [path, data] of Object.entries(entries)) {
    if (path === main || path === BUNDLE_MANIFEST || path.startsWith(BUNDLE_OWN_DIR) || path.endsWith("/") || !isProjectPath(path)) {
      continue;
    }
    files.push({ path, data: data as Uint8Array<ArrayBuffer> });
  }
  return {
    title: typeof manifest.title === "string" && manifest.title ? manifest.title : stem(basename(fileName)),
    source: new TextDecoder().decode(entries[main] ?? new Uint8Array()),
    files,
  };
}

/** What importing some files means: the main document and the files next to it. */
export interface ImportPlan {
  main: ImportEntry;
  /** The page title: the top folder's name, else the main file's. */
  title: string;
  /** Other files, with paths relative to the main file's directory. */
  files: { path: string; entry: ImportEntry }[];
  /** Files left out: outside the main file's directory, hidden, or too big. */
  skipped: number;
}

const stem = (name: string) => name.replace(/\.[^.]*$/, "");

/**
 * Decide which file is the document: `preferred` when given (a converted
 * document, beside the template it brought), else `main.typ` nearest the
 * top, else the only `.typ` file at the top, else the shallowest `.typ`
 * file (alphabetically). `undefined` when there is no `.typ` file at all.
 */
export function planImport(picked: readonly ImportEntry[], preferred?: string): ImportPlan | undefined {
  const entries = picked.filter(({ path }) => !path.split("/").some((part) => SKIPPED_DIRS.has(part)));
  const typ = entries
    .filter(({ path }) => path.toLowerCase().endsWith(".typ"))
    .sort((a, b) => depth(a.path) - depth(b.path) || a.path.localeCompare(b.path));
  if (!typ.length) return undefined;
  const top = depth(typ[0].path);
  const atTop = typ.filter(({ path }) => depth(path) === top);
  const main =
    typ.find(({ path }) => path === preferred) ??
    typ.find(({ path }) => basename(path).toLowerCase() === "main.typ") ??
    (atTop.length === 1 ? atTop[0] : typ[0]);
  const dir = main.path.includes("/") ? main.path.slice(0, main.path.lastIndexOf("/") + 1) : "";
  const title = main.path.includes("/") ? main.path.slice(0, main.path.indexOf("/")) : stem(main.path);
  let skipped = picked.length - entries.length;
  const files: ImportPlan["files"] = [];
  for (const entry of entries) {
    if (entry === main) continue;
    const path = entry.path.startsWith(dir) ? entry.path.slice(dir.length) : "";
    if (!isProjectPath(path) || basename(path).startsWith(".") || entry.size > MAX_FILE_BYTES) skipped++;
    else files.push({ path, entry });
  }
  return { main, title, files, skipped };
}

function depth(path: string): number {
  return path.split("/").length;
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** A file name for `title`: letters, digits, spaces, `_` and `-`. */
export function fileStem(title: string | undefined, fallback = "document"): string {
  return title?.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || fallback;
}

/**
 * The export of a page: its Typst source alone as `<title>.typ`, or, when
 * it has files, a `<title>.zip` holding `<title>/main.typ` and the files at
 * their paths, so `typst compile main.typ` works after unpacking.
 */
export function exportArchive(
  title: string | undefined,
  source: string,
  files: readonly ProjectFile[],
): { name: string; type: string; bytes: Uint8Array<ArrayBuffer> } {
  const name = fileStem(title);
  const text = strToU8(source) as Uint8Array<ArrayBuffer>;
  if (!files.length) return { name: `${name}.typ`, type: "text/plain", bytes: text };
  const entries: Record<string, Uint8Array> = { [`${name}/main.typ`]: text };
  // A file named main.typ would replace the document; it can't be one of
  // the page's files (it is the document), but don't trust that blindly.
  for (const file of files) if (file.path !== "main.typ") entries[`${name}/${file.path}`] = file.data;
  return { name: `${name}.zip`, type: "application/zip", bytes: zipSync(entries) as Uint8Array<ArrayBuffer> };
}
