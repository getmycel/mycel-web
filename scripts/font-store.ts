#!/usr/bin/env bun
/**
 * Build the self-hosted font store at `apps/web/public/fonts/store/`: fonts
 * that templates name but Typst doesn't ship, plus an `index.json` mapping
 * each family (lowercase, as Typst reports it) to its files. The engine asks
 * for a family when a document names it and no loaded font has it.
 *
 * The set is curated and freely licensed, all from CTAN: TeX Gyre (GUST Font
 * License), and Inter (SIL OFL), the face of Mycel's default template and
 * editor. Valid files already present are kept, so reruns only fetch what's
 * new or broken. The index also holds aliases (`"arial": "tex gyre heros"`),
 * which add no files: see `aliases` below.
 *
 *     bun scripts/font-store.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CTAN = "https://mirrors.ctan.org/fonts";
const STYLES = ["regular", "bold", "italic", "bolditalic"];

/** Family name → CTAN paths of its files. */
const families: Record<string, string[]> = {};
const add = (family: string, paths: string[]) => (families[family.toLowerCase()] = paths);

for (const [name, file] of [
  ["Adventor", "adventor"],
  ["Bonum", "bonum"],
  ["Cursor", "cursor"],
  ["Heros", "heros"],
  ["Heros Cn", "heroscn"],
  ["Pagella", "pagella"],
  ["Schola", "schola"],
  ["Termes", "termes"],
]) {
  add(`TeX Gyre ${name}`, STYLES.map((style) => `tex-gyre/opentype/texgyre${file}-${style}.otf`));
}
add("TeX Gyre Chorus", ["tex-gyre/opentype/texgyrechorus-mediumitalic.otf"]);
for (const [name, file] of [
  ["Bonum", "bonum"],
  ["DejaVu", "dejavu"],
  ["Pagella", "pagella"],
  ["Schola", "schola"],
  ["Termes", "termes"],
]) {
  add(`TeX Gyre ${name} Math`, [`tex-gyre-math/opentype/texgyre${file}-math.otf`]);
}

// Mycel's default template and the editor's document text.
add("Inter", ["Regular", "Italic", "SemiBold", "SemiBoldItalic", "Bold", "BoldItalic"].map((style) => `inter/opentype/Inter-${style}.otf`));

/**
 * Families templates name that Mycel can't ship (proprietary or system fonts),
 * drawn with a free family the app has: one from this store, or one of the
 * default fonts (`/fonts/`). The engine registers the stand-in's faces under
 * the alias, so the page renders without a missing-font warning; the preview
 * and PDF then use the stand-in, which is close in design and, for the TeX
 * Gyre ones, in metrics. Keep the keys lowercase.
 */
const DEFAULT_FAMILIES = new Set(["libertinus serif", "new computer modern", "dejavu sans mono"]);
const aliases: Record<string, string> = {};
const alias = (target: string, names: string[]) => {
  for (const name of names) aliases[name] = target;
};
alias("tex gyre termes", ["times new roman", "times", "tinos", "nimbus roman", "nimbus roman no9 l"]);
alias("tex gyre heros", ["arial", "helvetica", "helvetica neue", "liberation sans", "arimo", "nimbus sans", "nimbus sans l"]);
// No condensed aliases: Typst reads the Heros Cn files as family "TeX Gyre
// Heros" (condensed width), so "tex gyre heros cn" names no family, and an
// alias copies a whole family, which would usually draw regular-width Heros.
alias("tex gyre cursor", ["courier new", "courier", "liberation mono", "cousine", "nimbus mono", "nimbus mono ps"]);
alias("tex gyre pagella", ["palatino", "palatino linotype", "book antiqua", "urw palladio l"]);
alias("tex gyre bonum", ["bookman", "bookman old style", "itc bookman"]);
alias("tex gyre schola", ["century schoolbook", "new century schoolbook"]);
alias("tex gyre adventor", ["avant garde", "itc avant garde gothic"]);
alias("tex gyre chorus", ["zapf chancery", "itc zapf chancery"]);
alias("dejavu sans mono", ["consolas", "menlo", "monaco", "sf mono", "lucida console", "andale mono"]);
alias("libertinus serif", ["linux libertine", "linux libertine o"]);
alias("new computer modern", ["latin modern roman", "lmroman10", "cmu serif", "computer modern"]);

/**
 * Whether `data` starts like a font file (OpenType CFF, TrueType, or a
 * collection). Some CTAN mirrors answer with an HTML bot check and status
 * 200, which must never end up in the store.
 */
function isFont(data: Uint8Array): boolean {
  const tag = new TextDecoder("latin1").decode(data.subarray(0, 4));
  return tag === "OTTO" || tag === "true" || tag === "ttcf" || tag === "\0\x01\0\0";
}

/**
 * `mirrors.ctan.org` redirects each request to some mirror; retry bad answers
 * and failed connections (a mirror with a broken TLS chain, a reset), since
 * the next attempt usually lands on another mirror.
 */
async function download(path: string, attempts = 6): Promise<Uint8Array> {
  let problem = "";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(`${CTAN}/${path}`);
      const data = new Uint8Array(await response.arrayBuffer());
      if (response.ok && isFont(data)) return data;
      problem = response.ok ? `not a font (from ${response.url})` : `HTTP ${response.status}`;
    } catch (error) {
      problem = String(error);
    }
    await new Promise((r) => setTimeout(r, 500 * attempt));
  }
  throw new Error(`${path}: ${problem} after ${attempts} attempts`);
}

const out = join(import.meta.dir, "../apps/web/public/fonts/store");
mkdirSync(out, { recursive: true });
const index: Record<string, string[] | string> = {};
let fetched = 0;
for (const [family, paths] of Object.entries(families)) {
  index[family] = [];
  for (const path of paths) {
    const file = path.split("/").pop() ?? path;
    const target = join(out, file);
    // Re-fetch files from older runs that aren't fonts.
    if (!existsSync(target) || !isFont(readFileSync(target))) {
      writeFileSync(target, await download(path));
      fetched++;
    }
    (index[family] as string[]).push(file);
  }
}
for (const [name, target] of Object.entries(aliases)) {
  if (name in index) throw new Error(`alias ${name}: the store already has that family`);
  if (!(target in index) && !DEFAULT_FAMILIES.has(target)) throw new Error(`alias ${name}: no family ${target}`);
  index[name] = target;
}
writeFileSync(join(out, "index.json"), JSON.stringify(index, null, 2));
const stored = Object.values(index).filter(Array.isArray).length;
console.log(`font store: ${stored} families, ${Object.keys(aliases).length} aliases, ${fetched} files fetched → ${out}`);
