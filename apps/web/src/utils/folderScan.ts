/**
 * Finding the Typst projects in a local folder, the same way the desktop
 * app does (`project.rs`, `scan_folder`): every folder holding a `main.typ`
 * is one project (its subfolders are its chapters), and every other `.typ`
 * that no other `.typ` found includes or imports is one too.
 */

/** A file found in a folder: its path relative to the folder (`/` separators). */
export interface ScannedFile {
  rel: string;
  /** Its text, read only when references are needed. */
  text(): Promise<string>;
}

/** A Typst project in a folder. */
export interface ScannedProject {
  /** Its main `.typ`, relative to the folder. */
  rel: string;
  /** The folder's name for a `main.typ` (`root` at the top), else the file's name without `.typ`. */
  title: string;
}

/** Folders that never hold a document's sources. */
export const SKIPPED_FOLDERS = new Set(["node_modules", "target", "dist", "build", "__MACOSX"]);
/** How deep a scan looks below the folder. */
export const SCAN_DEPTH = 6;
/** A scan stops after this many `.typ` files. */
export const SCAN_FILES = 2_000;

export const isTypst = (path: string) => path.toLowerCase().endsWith(".typ");

/** Whether a folder or file name is skipped by a scan. */
export const skipped = (name: string) => name.startsWith(".") || SKIPPED_FOLDERS.has(name);

/** `rel` resolved against folder `dir` (both relative, `/` separators); `undefined` if it climbs out. */
export function resolveIn(dir: string, rel: string): string | undefined {
  const parts = rel.startsWith("/") ? [] : dir.split("/").filter(Boolean);
  for (const part of rel.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

const STRING = /"((?:[^"\\\n]|\\.)*)"/g;

/** The `.typ` files a Typst source names in string literals, relative to its folder `dir`. */
export function referencedTypst(source: string, dir: string): string[] {
  const found: string[] = [];
  for (const [, literal] of source.matchAll(STRING)) {
    if (!literal || literal.startsWith("@") || !isTypst(literal)) continue;
    const rel = resolveIn(dir, literal);
    if (rel !== undefined) found.push(rel);
  }
  return found;
}

const dirOf = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
const nameOf = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);

/**
 * The projects among `mains` (each a `main.typ`, whose folder wasn't looked
 * into further) and `loose` (the other `.typ` files found), sorted by path.
 * `root` names the folder scanned.
 */
export async function projectsIn(root: string, mains: string[], loose: ScannedFile[]): Promise<ScannedProject[]> {
  const used = new Set<string>();
  for (const file of loose) {
    let text: string;
    try {
      text = await file.text();
    } catch {
      continue;
    }
    for (const rel of referencedTypst(text, dirOf(file.rel))) used.add(rel);
  }
  const projects: ScannedProject[] = [
    ...mains.map((rel) => ({ rel, title: dirOf(rel) ? nameOf(dirOf(rel)) : root })),
    ...loose.filter((file) => !used.has(file.rel)).map((file) => ({ rel: file.rel, title: nameOf(file.rel).slice(0, -4) })),
  ];
  return projects.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}
