/**
 * The page's files as the document rail lists them: chapters the main
 * document includes (in reading order), `.typ` files nothing includes, text
 * sources, assets and bundled packages (one row per package). Pure, so the
 * rail's Files tab and its "N unused" badge read the same rows.
 */
import type { PageFileEntry } from "../composables/usePageFiles";

export interface FileRow {
  /** The file's path, or a bundled package's folder. */
  path: string;
  /** What the row shows: the path, or the package's spec. */
  label: string;
  /** The files the row stands for: its own path, or every file of the package. */
  files: string[];
  /** A bundled package: not a file to open. */
  package: boolean;
  /** Not read by the last compile (known only while it had no errors). */
  unused: boolean;
  detail: string;
}

export interface FileGroup {
  id: "chapters" | "not-included" | "sources" | "assets" | "packages";
  label: string;
  dimmed: boolean;
  rows: FileRow[];
}

const isTypst = (path: string) => path.toLowerCase().endsWith(".typ");
export const isBib = (path: string) => path.toLowerCase().endsWith(".bib");
const entryCount = (n: number) => (n === 1 ? "1 entry" : `${n} entries`);

/**
 * The package a bundled file belongs to: `packages/<namespace>/<name>/<version>/…`
 * (the `typst --package-path` layout a `.mycel` file uses).
 */
function packageOf(path: string): { dir: string; spec: string } | undefined {
  const match = /^packages\/([^/]+)\/([^/]+)\/([^/]+)\//.exec(path);
  return match ? { dir: match[0].slice(0, -1), spec: `@${match[1]}/${match[2]}:${match[3]}` } : undefined;
}

/**
 * The non-empty groups of `entries`. `includes` are the chapters in reading
 * order, `used` the paths the last settled compile read (`null` while it had
 * errors), `bibEntries` the entry count of each bibliography read so far.
 */
export function fileGroups(
  entries: readonly PageFileEntry[],
  includes: readonly string[],
  used: ReadonlySet<string> | null,
  bibEntries: ReadonlyMap<string, number> = new Map(),
): FileGroup[] {
  const row = (entry: PageFileEntry, chapter: boolean): FileRow => ({
    path: entry.path,
    label: entry.path,
    files: [entry.path],
    package: false,
    // A chapter the document includes is used by definition.
    unused: !chapter && !!used && !used.has(entry.path),
    detail: isBib(entry.path) && bibEntries.has(entry.path) ? entryCount(bibEntries.get(entry.path) ?? 0) : "",
  });
  // A bundled package is one row, not its files: they aren't the document's to edit.
  const packages = new Map<string, FileRow>();
  const own: PageFileEntry[] = [];
  for (const entry of entries) {
    const pkg = packageOf(entry.path);
    if (!pkg) {
      own.push(entry);
      continue;
    }
    const found = packages.get(pkg.dir) ?? {
      path: pkg.dir,
      label: pkg.spec,
      files: [],
      package: true,
      unused: !!used,
      detail: "bundled",
    };
    found.files.push(entry.path);
    // Used when the compile read any of its files.
    if (used?.has(entry.path)) found.unused = false;
    packages.set(pkg.dir, found);
  }
  const byPath = new Map(own.map((entry) => [entry.path, entry]));
  const typSources = (entry: PageFileEntry | undefined): entry is PageFileEntry =>
    !!entry && entry.kind === "source" && isTypst(entry.path);
  const chapters = [...new Set(includes)].map((path) => byPath.get(path)).filter(typSources);
  const chapterPaths = new Set(chapters.map((entry) => entry.path));
  const rest = own.filter((entry) => typSources(entry) && !chapterPaths.has(entry.path));
  const sources = own.filter((entry) => entry.kind === "source" && !isTypst(entry.path));
  const assets = own.filter((entry) => entry.kind === "asset");
  const groups: FileGroup[] = [
    { id: "chapters", label: "Chapters", dimmed: false, rows: chapters.map((entry) => row(entry, true)) },
    { id: "not-included", label: "Not included", dimmed: true, rows: rest.map((entry) => row(entry, false)) },
    { id: "sources", label: "Sources", dimmed: false, rows: sources.map((entry) => row(entry, false)) },
    { id: "assets", label: "Assets", dimmed: false, rows: assets.map((entry) => row(entry, false)) },
    {
      id: "packages",
      label: "Packages",
      dimmed: false,
      rows: [...packages.values()].sort((a, b) => a.label.localeCompare(b.label)),
    },
  ];
  return groups.filter((group) => group.rows.length > 0);
}

/** The rows of `groups` the last compile didn't read. */
export function unusedRows(groups: readonly FileGroup[]): FileRow[] {
  return groups.flatMap((group) => group.rows.filter((r) => r.unused));
}
