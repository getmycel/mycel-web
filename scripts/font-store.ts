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

// Free families Universe templates name most (2026-12-05 sweep), all from
// CTAN. Licences: SIL OFL 1.1 (Source, Fira, Plex, Noto, STIX Two, Libertinus,
// Inconsolata, Open Sans, Lato, EB Garamond, Fira Math, Font Awesome Free's
// fonts), Apache 2.0 (Roboto), the Bitstream Vera licence (DejaVu), GUST Font
// License (New Computer Modern).
const four = (dir: string, files: [string, string, string, string]) => files.map((file) => `${dir}/${file}`);
add("Source Sans 3", four("sourcesans/fonts", ["SourceSans3-Regular.otf", "SourceSans3-Bold.otf", "SourceSans3-RegularIt.otf", "SourceSans3-BoldIt.otf"]));
add("Source Serif 4", four("sourceserif/fonts", ["SourceSerif4-Regular.otf", "SourceSerif4-Bold.otf", "SourceSerif4-RegularIt.otf", "SourceSerif4-BoldIt.otf"]));
add("Fira Sans", four("fira/opentype", ["FiraSans-Regular.otf", "FiraSans-Bold.otf", "FiraSans-Italic.otf", "FiraSans-BoldItalic.otf"]));
add("Fira Mono", ["FiraMono-Regular.otf", "FiraMono-Bold.otf"].map((file) => `fira/opentype/${file}`));
add("Fira Math", ["firamath/FiraMath-Regular.otf"]);
add("IBM Plex Sans", four("plex/opentype", ["IBMPlexSans-Regular.otf", "IBMPlexSans-Bold.otf", "IBMPlexSans-Italic.otf", "IBMPlexSans-BoldItalic.otf"]));
add("IBM Plex Mono", four("plex/opentype", ["IBMPlexMono-Regular.otf", "IBMPlexMono-Bold.otf", "IBMPlexMono-Italic.otf", "IBMPlexMono-BoldItalic.otf"]));
add("Roboto", four("roboto/opentype", ["Roboto-Regular.otf", "Roboto-Bold.otf", "Roboto-Italic.otf", "Roboto-BoldItalic.otf"]));
add("Noto Sans", four("noto/truetype", ["NotoSans-Regular.ttf", "NotoSans-Bold.ttf", "NotoSans-Italic.ttf", "NotoSans-BoldItalic.ttf"]));
add("Noto Serif", four("noto/truetype", ["NotoSerif-Regular.ttf", "NotoSerif-Bold.ttf", "NotoSerif-Italic.ttf", "NotoSerif-BoldItalic.ttf"]));
add("DejaVu Sans", four("dejavu/truetype", ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf", "DejaVuSans-Oblique.ttf", "DejaVuSans-BoldOblique.ttf"]));
add("New Computer Modern Sans", four("newcomputermodern/otf", ["NewCMSans10-Regular.otf", "NewCMSans10-Bold.otf", "NewCMSans10-Oblique.otf", "NewCMSans10-BoldOblique.otf"]));
add("New Computer Modern Mono", four("newcomputermodern/otf", ["NewCMMono10-Regular.otf", "NewCMMono10-Bold.otf", "NewCMMono10-Italic.otf", "NewCMMono10-BoldOblique.otf"]));
add("Libertinus Sans", ["LibertinusSans-Regular.otf", "LibertinusSans-Bold.otf", "LibertinusSans-Italic.otf"].map((file) => `libertinus-fonts/otf/${file}`));
add("Libertinus Math", ["libertinus-fonts/otf/LibertinusMath-Regular.otf"]);
add("STIX Two Text", four("stix2-otf", ["STIXTwoText-Regular.otf", "STIXTwoText-Bold.otf", "STIXTwoText-Italic.otf", "STIXTwoText-BoldItalic.otf"]));
add("STIX Two Math", ["stix2-otf/STIXTwoMath-Regular.otf"]);
// Inconsolata's CTAN files name their family "Inconsolatazi4"; "inconsolata" is an alias.
add("Inconsolatazi4", ["inconsolata/opentype/Inconsolatazi4-Regular.otf", "inconsolata/opentype/Inconsolatazi4-Bold.otf"]);
add("Open Sans", four("opensans/truetype", ["OpenSans-Regular.ttf", "OpenSans-Bold.ttf", "OpenSans-Italic.ttf", "OpenSans-BoldItalic.ttf"]));
add("Lato", four("lato/truetype", ["Lato-Regular.ttf", "Lato-Bold.ttf", "Lato-Italic.ttf", "Lato-BoldItalic.ttf"]));
add("EB Garamond", four("ebgaramond/opentype", ["EBGaramond-Regular.otf", "EBGaramond-Bold.otf", "EBGaramond-Italic.otf", "EBGaramond-BoldItalic.otf"]));
add("Font Awesome 7 Free", ["FontAwesome7Free-Regular-400.otf", "FontAwesome7Free-Solid-900.otf"].map((file) => `fontawesome7/opentype/${file}`));
add("Font Awesome 7 Brands", ["fontawesome7/opentype/FontAwesome7Brands-Regular-400.otf"]);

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
alias("tex gyre termes", ["times new roman", "times", "tinos", "liberation serif", "nimbus roman", "nimbus roman no9 l", "nimbusromno9l"]);
// Renamed or free families not on CTAN, closest ones the store has.
alias("source sans 3", ["source sans pro"]);
alias("source serif 4", ["source serif pro"]);
alias("inconsolatazi4", ["inconsolata"]);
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
alias("dejavu sans mono", [
  "consolas",
  "menlo",
  "monaco",
  "sf mono",
  "lucida console",
  "andale mono",
  // Free, but not on CTAN: drawn monospaced rather than in the body font.
  "jetbrains mono",
  "fira code",
  "cascadia code",
  "cascadia mono",
  "source code pro",
]);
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
 * the next attempt usually lands on another mirror. Each attempt has a time
 * limit: a mirror that stalls mid-download once held CI for over half an hour.
 */
async function download(path: string, attempts = 6): Promise<Uint8Array> {
  let problem = "";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(`${CTAN}/${path}`, { signal: AbortSignal.timeout(30_000) });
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
const missing: { path: string; target: string }[] = [];
for (const [family, paths] of Object.entries(families)) {
  index[family] = [];
  for (const path of paths) {
    const file = path.split("/").pop() ?? path;
    const target = join(out, file);
    // Re-fetch files from older runs that aren't fonts.
    if (!existsSync(target) || !isFont(readFileSync(target))) missing.push({ path, target });
    (index[family] as string[]).push(file);
  }
}
// A few downloads at a time, each to whichever mirror it's sent to.
const queue = [...missing];
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) writeFileSync(next.target, await download(next.path));
  }),
);
const fetched = missing.length;
for (const [name, target] of Object.entries(aliases)) {
  if (name in index) throw new Error(`alias ${name}: the store already has that family`);
  if (!(target in index) && !DEFAULT_FAMILIES.has(target)) throw new Error(`alias ${name}: no family ${target}`);
  index[name] = target;
}
writeFileSync(join(out, "index.json"), JSON.stringify(index, null, 2));
const stored = Object.values(index).filter(Array.isArray).length;
console.log(`font store: ${stored} families, ${Object.keys(aliases).length} aliases, ${fetched} files fetched → ${out}`);
