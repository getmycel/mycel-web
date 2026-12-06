/**
 * Importing `.docx` and Markdown: the document becomes a `.typ` entry in
 * its place, with its files (a `.docx`'s images) beside it, before the
 * import is planned like any Typst project.
 */
import { canConvert, convertDocument, type ConvertedDocument } from "@mycel/engine";
import type { ImportEntry } from "./projectFiles";

export interface ConvertedImport {
  entries: ImportEntry[];
  /** What the conversion left out, for the user. */
  notes: string[];
  /**
   * The converted document's path: the page to import. A `.docx` also
   * brings a `template.typ`, which mustn't be taken for the page.
   */
  main?: string;
}

/**
 * Converts the document among `entries` when there is no `.typ` file: a
 * Typst project's `README.md` stays a plain file. With several documents,
 * the shallowest (then first by name) is converted and the rest stay files.
 *
 * @throws when the document can't be read, with a message for people.
 */
export async function convertImports(
  entries: readonly ImportEntry[],
  convert: (name: string, bytes: Uint8Array, present?: readonly string[]) => Promise<ConvertedDocument> = convertDocument,
): Promise<ConvertedImport> {
  if (entries.some(({ path }) => path.toLowerCase().endsWith(".typ"))) return { entries: [...entries], notes: [] };
  const document = entries
    .filter(({ path }) => canConvert(path))
    .sort((a, b) => depth(a.path) - depth(b.path) || a.path.localeCompare(b.path))[0];
  if (!document) return { entries: [...entries], notes: [] };

  const dir = document.path.slice(0, document.path.lastIndexOf("/") + 1);
  // What came with the document, as paths relative to it: a Markdown image
  // outside this list (a file picked alone) becomes its alt text.
  const present = entries.filter((e) => e !== document && e.path.startsWith(dir)).map((e) => e.path.slice(dir.length));
  const converted = await convert(basename(document.path), await document.read(), present);
  const source = new TextEncoder().encode(converted.source) as Uint8Array<ArrayBuffer>;
  const files = converted.files.map(({ path, data }) => ({ path: `${dir}${path}`, size: data.byteLength, read: async () => data }));
  // `template.docx` would become `template.typ`, the name of its own template.
  let main = `${dir}${stem(basename(document.path))}.typ`;
  if (files.some(({ path }) => path === main)) main = `${dir}${stem(basename(document.path))} (document).typ`;
  const made: ImportEntry[] = [{ path: main, size: source.byteLength, read: async () => source }, ...files];
  const taken = new Set(made.map(({ path }) => path));
  // The document itself is replaced; a file at a path the conversion uses
  // (a folder's own `media/image1.png`) gives way to the document's.
  const rest = entries.filter((entry) => entry !== document && !taken.has(entry.path));
  return { entries: [...made, ...rest], notes: converted.notes, main };
}

function depth(path: string): number {
  return path.split("/").length;
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function stem(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}
