/**
 * Uploading a Typst package (a template folder or zip) into the workspace
 * library: find its `typst.toml`, read what Mycel needs from it, and pack the
 * files as the `.tar.gz` the engine loads packages from. Pure helpers; the
 * library composable does the storing.
 */
import { gzipSync, strToU8 } from "fflate";
import { MAX_FILE_BYTES, type ImportEntry } from "./projectFiles";

/** What Mycel reads from a package's `typst.toml`. */
export interface PackageManifest {
  name: string;
  version: string;
  entrypoint: string;
  description: string;
  /** The `[template]` section, when the package is a template. */
  template: { path: string; entrypoint: string; thumbnail: string | null } | null;
}

/** Folders and files never packed (version control, OS clutter). */
const SKIPPED = new Set([".git", ".github", "node_modules", ".DS_Store", "__MACOSX"]);

/** A TOML basic or literal string, or `undefined` when `raw` isn't one. */
function tomlString(raw: string): string | undefined {
  const value = raw.trim();
  const basic = /^"((?:[^"\\]|\\.)*)"/.exec(value);
  if (basic) {
    return basic[1].replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (_, esc: string) => {
      if (esc[0] === "u" || esc[0] === "U") return String.fromCodePoint(parseInt(esc.slice(1), 16));
      return ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" } as Record<string, string>)[esc] ?? esc;
    });
  }
  return /^'([^']*)'/.exec(value)?.[1];
}

/**
 * Read the keys Mycel needs from a `typst.toml`: `[package]` name, version,
 * entrypoint and description, and the `[template]` section. Only top-level
 * `key = "string"` lines are read; anything else is skipped, and the engine
 * checks the full manifest when it loads the package.
 *
 * @throws When a required key is missing or the name or version is invalid.
 */
export function readManifest(text: string): PackageManifest {
  const sections = new Map<string, Map<string, string>>();
  let current = "";
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[([A-Za-z0-9_.-]+)\]\s*(?:#.*)?$/.exec(line);
    if (header) {
      current = header[1];
      continue;
    }
    const pair = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
    const value = pair ? tomlString(pair[2]) : undefined;
    if (pair && value !== undefined) {
      const section = sections.get(current) ?? new Map<string, string>();
      section.set(pair[1], value);
      sections.set(current, section);
    }
  }
  const pkg = sections.get("package");
  const name = pkg?.get("name");
  const version = pkg?.get("version");
  const entrypoint = pkg?.get("entrypoint");
  if (!name || !version || !entrypoint) {
    throw new Error("typst.toml needs name, version and entrypoint under [package]");
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`the package name "${name}" isn't a valid Typst package name`);
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`the version "${version}" isn't of the form 1.2.3`);
  const tpl = sections.get("template");
  const path = tpl?.get("path");
  const main = tpl?.get("entrypoint");
  return {
    name,
    version,
    entrypoint,
    description: pkg?.get("description") ?? "",
    template: path && main ? { path, entrypoint: main, thumbnail: tpl?.get("thumbnail") ?? null } : null,
  };
}

/** A package ready to store: its manifest, files (relative to `typst.toml`) and what was left out. */
export interface PackagePlan {
  manifest: PackageManifest;
  /** `@local/name:version`. */
  spec: string;
  files: { path: string; entry: ImportEntry }[];
  /** The thumbnail's entry, when the manifest names one that exists. */
  thumbnail: ImportEntry | undefined;
  skipped: number;
}

/**
 * Plan a package from picked files (a folder, an unpacked zip): the
 * shallowest `typst.toml` is the package root; files outside it, version
 * control, hidden and oversized files are left out.
 *
 * @throws When there's no `typst.toml`, it's invalid, or its entrypoint is missing.
 */
export async function planPackage(picked: readonly ImportEntry[]): Promise<PackagePlan> {
  const kept = picked.filter(({ path }) => !path.split("/").some((part) => SKIPPED.has(part)));
  const toml = kept
    .filter(({ path }) => path === "typst.toml" || path.endsWith("/typst.toml"))
    .sort((a, b) => a.path.split("/").length - b.path.split("/").length)[0];
  if (!toml) throw new Error("this isn't a Typst package: there's no typst.toml");
  const manifest = readManifest(new TextDecoder().decode(await toml.read()));
  const root = toml.path.slice(0, toml.path.length - "typst.toml".length);
  let skipped = picked.length - kept.length;
  const files: PackagePlan["files"] = [];
  for (const entry of kept) {
    const path = entry.path.slice(root.length);
    const hidden = path.split("/").some((part) => part.startsWith("."));
    if (!entry.path.startsWith(root) || hidden || entry.size > MAX_FILE_BYTES) skipped++;
    else files.push({ path, entry });
  }
  const has = (path: string) => files.some((file) => file.path === normalize(path));
  if (!has(manifest.entrypoint)) throw new Error(`the package's entrypoint ${manifest.entrypoint} is missing`);
  const thumbnailPath = manifest.template?.thumbnail;
  const thumbnail = thumbnailPath ? files.find((file) => file.path === normalize(thumbnailPath))?.entry : undefined;
  return { manifest, spec: `@local/${manifest.name}:${manifest.version}`, files, thumbnail, skipped };
}

/** A manifest path as a plain relative path (`./src/lib.typ` → `src/lib.typ`). */
function normalize(path: string): string {
  return path.replace(/^\.\//, "").replace(/^\//, "");
}

/** Write `value` as a zero-padded octal tar header field of `width` bytes (with its NUL). */
function octal(header: Uint8Array, offset: number, width: number, value: number) {
  header.set(strToU8(value.toString(8).padStart(width - 1, "0")), offset);
}

/** Split a path into ustar's `prefix` (≤155 bytes) and `name` (≤100 bytes). */
function ustarName(path: string): [prefix: Uint8Array, name: Uint8Array] {
  const bytes = strToU8(path);
  if (bytes.length <= 100) return [new Uint8Array(), bytes];
  for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
    const prefix = strToU8(path.slice(0, i));
    const name = strToU8(path.slice(i + 1));
    if (prefix.length <= 155 && name.length <= 100) return [prefix, name];
  }
  throw new Error(`the path ${path} is too long to pack`);
}

/** A `.tar.gz` of `files` (regular files only, ustar format). */
export function tarGz(files: readonly { path: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const blocks: Uint8Array[] = [];
  for (const { path, data } of files) {
    const header = new Uint8Array(512);
    const [prefix, name] = ustarName(path);
    header.set(name, 0);
    octal(header, 100, 8, 0o644); // mode
    octal(header, 108, 8, 0); // uid
    octal(header, 116, 8, 0); // gid
    octal(header, 124, 12, data.length); // size
    octal(header, 136, 12, 0); // mtime: fixed, so the same files give the same archive
    header.fill(0x20, 148, 156); // checksum counts as spaces while summing
    header[156] = 0x30; // regular file
    header.set(strToU8("ustar\u000000"), 257);
    header.set(prefix, 345);
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.set(strToU8(`${sum.toString(8).padStart(6, "0")}\u0000 `), 148);
    blocks.push(header, data, new Uint8Array((512 - (data.length % 512)) % 512));
  }
  blocks.push(new Uint8Array(1024)); // two empty blocks end the archive
  const tar = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const block of blocks) {
    tar.set(block, at);
    at += block.length;
  }
  return gzipSync(tar, { mtime: 0 }) as Uint8Array<ArrayBuffer>;
}

/**
 * Point a library template's starter at the stored version: a starter that
 * imports `@local/name:<other version>` (a stale version in the template's
 * repository) or `@preview/name:<version>` (a template written for Typst
 * Universe, or not published there at all) would otherwise ask for a
 * package that isn't there.
 */
export function pinLocalImports(source: string, spec: string): string {
  const name = /^@local\/([^:]+):/.exec(spec)?.[1];
  if (!name) return source;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return source.replace(new RegExp(`(["'])@(?:local|preview)/${escaped}:[0-9][^"']*\\1`, "g"), `$1${spec}$1`);
}
